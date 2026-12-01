import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QuotaCreationError } from "@/modules/afiliaciones/quotas/Services/QuotaCreationService";

const mocks = vi.hoisted(() => {
  class ApiAuthorizationError extends Error {
    public constructor(message: string, public readonly status: 401 | 403) { super(message); }
  }
  return {
    requireApiPermission: vi.fn(),
    consumeRateLimit: vi.fn(),
    preview: vi.fn(),
    create: vi.fn(),
    ApiAuthorizationError,
  };
});

vi.mock("@/modules/auth/context/api-authorization", () => ({
  ApiAuthorizationError: mocks.ApiAuthorizationError,
  requireApiPermission: mocks.requireApiPermission,
}));
vi.mock("@/lib/security/rate-limit", () => ({ consumeRateLimit: mocks.consumeRateLimit }));
vi.mock("@/modules/afiliaciones/quotas/Services/QuotaCreationService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/afiliaciones/quotas/Services/QuotaCreationService")>();
  class MockQuotaCreationService {
    public preview(...args: Parameters<typeof mocks.preview>) { return mocks.preview(...args); }
    public create(...args: Parameters<typeof mocks.create>) { return mocks.create(...args); }
  }
  return { ...actual, QuotaCreationService: MockQuotaCreationService };
});

import { GET, POST } from "./route";

const user = { id: 7 };
const params = { params: Promise.resolve({ personId: "12" }) };
const preview = {
  identity: { personId: 12, fullName: "Ana", documentType: "DNI", documentNumber: "12345678", institutionalCode: "00212", categoryCode: "A", membershipType: "A" },
  preview: { inicio: "2027-01-01", fin: "2027-12-31", anio: 2027, importe: "150", moneda: "S/", tipo: "A", puede: true, motivo: null, ultimaFin: "2026-12-31", anticipada: false, lineas: null, socioCodigo: null, idempotencyKey: null, idempotente: false },
};

describe("new-quota route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireApiPermission.mockResolvedValue(user);
    mocks.consumeRateLimit.mockReturnValue({ allowed: true, retryAfterSeconds: 0 });
    mocks.preview.mockResolvedValue(preview);
    mocks.create.mockResolvedValue({ ...preview, idempotent: false, syncStatus: "SYNCED", syncMessage: null, message: "ok" });
  });
  afterEach(() => vi.restoreAllMocks());

  it("GET exige create:quotas y devuelve la vista previa", async () => {
    const response = await GET(new Request("http://localhost/api/afiliaciones/quotas/associates/12/new-quota"), params);
    expect(response.status).toBe(200);
    expect(mocks.requireApiPermission).toHaveBeenCalledWith("create", "quotas");
    expect(mocks.consumeRateLimit).toHaveBeenCalledWith("quota-preview:7", 30, 60_000);
    await expect(response.json()).resolves.toMatchObject({ success: true, data: { preview: { puede: true } } });
  });

  it("POST usa la clave de idempotencia y devuelve 201", async () => {
    const response = await POST(new Request("http://localhost/api/afiliaciones/quotas/associates/12/new-quota", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ idempotencyKey: "quota-key-1234567890" }),
    }), params);
    expect(response.status).toBe(201);
    expect(mocks.create).toHaveBeenCalledWith(12, { id: 7 }, { idempotencyKey: "quota-key-1234567890" }, expect.any(String));
  });

  it("protege auth, rate limit y payload", async () => {
    mocks.requireApiPermission.mockRejectedValueOnce(new mocks.ApiAuthorizationError("x", 401));
    expect((await GET(new Request("http://localhost/api/afiliaciones/quotas/associates/12/new-quota"), params)).status).toBe(401);

    mocks.consumeRateLimit.mockReturnValueOnce({ allowed: false, retryAfterSeconds: 20 });
    const limited = await GET(new Request("http://localhost/api/afiliaciones/quotas/associates/12/new-quota"), params);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("20");

    expect((await POST(new Request("http://localhost/api/afiliaciones/quotas/associates/12/new-quota", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{",
    }), params)).status).toBe(400);
  });

  it("mapea operación incierta sin simular éxito", async () => {
    mocks.create.mockRejectedValue(new QuotaCreationError("Resultado incierto.", "SIE_OPERATION_UNCERTAIN", 502));
    const response = await POST(new Request("http://localhost/api/afiliaciones/quotas/associates/12/new-quota", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ idempotencyKey: "quota-key-1234567890" }),
    }), params);
    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toMatchObject({ success: false, code: "SIE_OPERATION_UNCERTAIN" });
  });
});
