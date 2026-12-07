import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireApiPermission: vi.fn(),
  assertQuotaFinancialV2Enabled: vi.fn(),
  consumeRateLimit: vi.fn(),
  getSummary: vi.fn(),
}));

vi.mock("@/modules/auth/context/api-authorization", () => {
  class ApiAuthorizationError extends Error {
    public constructor(message: string, public readonly status: 401 | 403) { super(message); }
  }
  return { ApiAuthorizationError, requireApiPermission: mocks.requireApiPermission };
});

vi.mock("@/modules/afiliaciones/quotas/Config/QuotaFinancialConfig", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/afiliaciones/quotas/Config/QuotaFinancialConfig")>();
  return { ...actual, assertQuotaFinancialV2Enabled: mocks.assertQuotaFinancialV2Enabled };
});

vi.mock("@/lib/security/rate-limit", () => ({ consumeRateLimit: mocks.consumeRateLimit }));

vi.mock("@/modules/afiliaciones/quotas/Services/QuotaFinancialSummaryService", () => ({
  QuotaFinancialSummaryService: class {
    public getSummary() { return mocks.getSummary(); }
  },
}));

import { GET } from "./route";
import { NextRequest } from "next/server";
import { ApiAuthorizationError } from "@/modules/auth/context/api-authorization";
import { QuotaFinancialConfigurationError } from "@/modules/afiliaciones/quotas/Config/QuotaFinancialConfig";

function request() {
  return new NextRequest("http://localhost/api/afiliaciones/quotas/financial/summary");
}

describe("GET /api/afiliaciones/quotas/financial/summary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireApiPermission.mockResolvedValue({ id: 1 });
    mocks.assertQuotaFinancialV2Enabled.mockImplementation(() => {});
    mocks.consumeRateLimit.mockReturnValue({ allowed: true, remaining: 29, retryAfterSeconds: 0 });
    mocks.getSummary.mockResolvedValue({ generatedAt: "2026-12-03T00:00:00Z", byCurrency: [] });
  });

  it("exige autenticacion y permisos", async () => {
    mocks.requireApiPermission.mockRejectedValueOnce(new ApiAuthorizationError("x", 403));
    const response = await GET(request());
    expect(response.status).toBe(403);
  });

  it("responde 503 cuando el contrato v2 esta deshabilitado", async () => {
    mocks.assertQuotaFinancialV2Enabled.mockImplementationOnce(() => { throw new QuotaFinancialConfigurationError("deshabilitado", "DISABLED"); });
    const response = await GET(request());
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ code: "FEATURE_DISABLED" });
  });

  it("responde 429 si excede el limite", async () => {
    mocks.consumeRateLimit.mockReturnValueOnce({ allowed: false, remaining: 0, retryAfterSeconds: 60 });
    const response = await GET(request());
    expect(response.status).toBe(429);
  });

  it("devuelve el resumen financiero", async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ success: true, data: { byCurrency: [] } });
    expect(mocks.getSummary).toHaveBeenCalled();
  });
});
