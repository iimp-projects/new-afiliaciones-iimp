import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class ApiAuthorizationError extends Error {
    public constructor(message: string, public readonly status: 401 | 403) { super(message); }
  }
  class QuotaTariffsConfigurationError extends Error {
    public constructor(message: string, public readonly code: "DISABLED" | "WRITE_DISABLED" | "INVALID") { super(message); }
  }
  return {
    requireApiPermission: vi.fn(),
    consumeRateLimit: vi.fn(),
    assertQuotaTariffsEnabled: vi.fn(),
    isQuotaTariffsEnabled: vi.fn(() => true),
    list: vi.fn(),
    ApiAuthorizationError,
    QuotaTariffsConfigurationError,
  };
});

vi.mock("@/modules/auth/context/api-authorization", () => ({
  ApiAuthorizationError: mocks.ApiAuthorizationError,
  requireApiPermission: mocks.requireApiPermission,
}));

vi.mock("@/modules/afiliaciones/quotas/tariffs/Config/QuotaTariffsConfig", () => ({
  QuotaTariffsConfigurationError: mocks.QuotaTariffsConfigurationError,
  assertQuotaTariffsEnabled: mocks.assertQuotaTariffsEnabled,
  assertQuotaTariffsWriteEnabled: vi.fn(),
  isQuotaTariffsEnabled: mocks.isQuotaTariffsEnabled,
  isQuotaTariffsWriteEnabled: vi.fn(() => true),
}));

vi.mock("@/lib/security/rate-limit", () => ({ consumeRateLimit: mocks.consumeRateLimit }));

vi.mock("@/modules/afiliaciones/quotas/tariffs/Services/QuotaTariffQueryService", () => ({
  QuotaTariffQueryService: class {
    public list() { return mocks.list(); }
  },
  buildTariffYearConfig: vi.fn(),
}));

vi.mock("@/modules/afiliaciones/quotas/tariffs/Repositories/PrismaQuotaTariffRepository", () => ({
  PrismaQuotaTariffRepository: class {},
}));

import { GET } from "./route";
import { NextRequest } from "next/server";

function request() {
  return new NextRequest("http://localhost/api/afiliaciones/quotas/tariffs?page=1&pageSize=10");
}

describe("GET /api/afiliaciones/quotas/tariffs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireApiPermission.mockResolvedValue({ id: 7 });
    mocks.assertQuotaTariffsEnabled.mockImplementation(() => {});
    mocks.consumeRateLimit.mockReturnValue({ allowed: true, remaining: 59, retryAfterSeconds: 0 });
    mocks.list.mockResolvedValue({ items: [], meta: { page: 1, pageSize: 10, total: 0, totalPages: 1 } });
  });

  it("exige permisos y responde 403", async () => {
    mocks.requireApiPermission.mockRejectedValueOnce(new mocks.ApiAuthorizationError("x", 403));
    const response = await GET(request());
    expect(response.status).toBe(403);
  });

  it("responde 503 si el módulo está deshabilitado", async () => {
    mocks.assertQuotaTariffsEnabled.mockImplementationOnce(() => { throw new mocks.QuotaTariffsConfigurationError("deshabilitado", "DISABLED"); });
    const response = await GET(request());
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ code: "FEATURE_DISABLED" });
  });

  it("responde 429 si excede el límite", async () => {
    mocks.consumeRateLimit.mockReturnValueOnce({ allowed: false, remaining: 0, retryAfterSeconds: 60 });
    const response = await GET(request());
    expect(response.status).toBe(429);
  });

  it("lista tarifas con paginación", async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ success: true, data: { meta: { page: 1, pageSize: 10 } } });
    expect(mocks.requireApiPermission).toHaveBeenCalledWith("read", "quota-tariffs");
    expect(mocks.list).toHaveBeenCalled();
  });
});
