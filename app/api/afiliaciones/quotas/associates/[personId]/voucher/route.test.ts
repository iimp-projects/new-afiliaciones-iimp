import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VoucherRequestError } from "@/modules/afiliaciones/vouchers/Models/VoucherRequest";

const mocks = vi.hoisted(() => {
  class ApiAuthorizationError extends Error {
    public constructor(message: string, public readonly status: 401 | 403) { super(message); }
  }
  return { requireApiPermission: vi.fn(), consumeRateLimit: vi.fn(), preview: vi.fn(), list: vi.fn(), create: vi.fn(), ApiAuthorizationError };
});

vi.mock("@/modules/auth/context/api-authorization", () => ({ ApiAuthorizationError: mocks.ApiAuthorizationError, requireApiPermission: mocks.requireApiPermission }));
vi.mock("@/lib/security/rate-limit", () => ({ consumeRateLimit: mocks.consumeRateLimit }));
vi.mock("@/modules/afiliaciones/vouchers/Services/ManualVoucherRequestService", () => {
  class MockService {
    public preview(...args: Parameters<typeof mocks.preview>) { return mocks.preview(...args); }
    public list(...args: Parameters<typeof mocks.list>) { return mocks.list(...args); }
    public create(...args: Parameters<typeof mocks.create>) { return mocks.create(...args); }
  }
  return { ManualVoucherRequestService: MockService };
});

import { GET, POST } from "./route";

const user = { id: 7 };
const params = { params: Promise.resolve({ personId: "12" }) };
const preview = {
  identity: { personId: 12, fullName: "Ana", documentType: "DNI", documentNumber: "12345678", institutionalCode: "00212", membershipType: "A" },
  pending: [{ concepto: "CUOTA", anno: 2026, moneda: "S/", monto: 150 }],
  activeRequest: null,
  blocked: false,
};

describe("manual voucher route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireApiPermission.mockResolvedValue(user);
    mocks.consumeRateLimit.mockReturnValue({ allowed: true, retryAfterSeconds: 0 });
    mocks.preview.mockResolvedValue(preview);
    mocks.list.mockResolvedValue([]);
    mocks.create.mockResolvedValue({ request: { id: 1, status: "GENERATED", voucher: 5001 }, outcome: "GENERATED", reconciledQuotas: 1 });
  });
  afterEach(() => vi.restoreAllMocks());

  it("GET devuelve vista previa y solicitudes", async () => {
    const response = await GET(new Request("http://localhost/api/afiliaciones/quotas/associates/12/voucher"), params);
    expect(response.status).toBe(200);
    expect(mocks.requireApiPermission).toHaveBeenCalledWith("read", "quotas");
    await expect(response.json()).resolves.toMatchObject({ success: true, data: { pending: [{ anno: 2026 }], requests: [] } });
  });

  it("POST crea la solicitud y responde 201", async () => {
    const response = await POST(new Request("http://localhost/api/afiliaciones/quotas/associates/12/voucher", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tipoPago: 1, selection: [{ concepto: "CUOTA", anno: 2026 }] }),
    }), params);
    expect(response.status).toBe(201);
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ personId: 12, actorUserId: 7, tipoPago: 1 }), expect.any(String));
  });

  it("bloquea cobros de cuotas en voucher desde el endpoint interno", async () => {
    mocks.create.mockRejectedValueOnce(new VoucherRequestError("La CUOTA 2026 ya está en voucher.", "QUOTA_EN_VOUCHER", 409));
    const response = await POST(new Request("http://localhost/api/afiliaciones/quotas/associates/12/voucher", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tipoPago: 1, selection: [{ concepto: "CUOTA", anno: 2026 }] }),
    }), params);
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ success: false, code: "QUOTA_EN_VOUCHER" });
  });

  it("protege autorización, rate limit y medio de pago", async () => {
    mocks.requireApiPermission.mockRejectedValueOnce(new mocks.ApiAuthorizationError("x", 401));
    expect((await GET(new Request("http://localhost/api/afiliaciones/quotas/associates/12/voucher"), params)).status).toBe(401);

    mocks.consumeRateLimit.mockReturnValueOnce({ allowed: false, retryAfterSeconds: 30 });
    const limited = await POST(new Request("http://localhost/api/afiliaciones/quotas/associates/12/voucher", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tipoPago: 1, selection: [] }) }), params);
    expect(limited.status).toBe(429);

    const invalid = await POST(new Request("http://localhost/api/afiliaciones/quotas/associates/12/voucher", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tipoPago: 5, selection: [{ concepto: "CUOTA", anno: 2026 }] }) }), params);
    expect(invalid.status).toBe(400);
  });
});
