import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requireApiPermission: vi.fn(),
  execute: vi.fn(),
  groupBy: vi.fn(),
}));

vi.mock("@/modules/auth/context/api-authorization", () => ({
  requireApiPermission: mocks.requireApiPermission,
  apiAuthorizationStatus: (error: unknown) => (error as { status?: number })?.status ?? 500,
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    associateQuota: { groupBy: mocks.groupBy },
  },
}));

vi.mock("@/modules/afiliaciones/asociados/Services/ExportAsociadosService", () => ({
  ExportAsociadosService: class {
    execute = mocks.execute;
  },
}));

import { GET } from "./route";

const URL_WITH_FILTERS =
  "http://localhost/api/afiliaciones/asociados/export?q=ana&type=ACTIVE&sort=desc" +
  "&gender=FEMALE&country=1&university=2&company=3&status=ACTIVE&pendiente=si" +
  "&finDesde=2026-01-01&finHasta=2026-12-31&from=2026-01-01&to=2026-01-31&inactivos=1";

describe("GET /api/afiliaciones/asociados/export", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireApiPermission.mockResolvedValue(undefined);
    mocks.groupBy.mockResolvedValue([]);
    mocks.execute.mockResolvedValue(Buffer.from("xlsx"));
  });

  it("exige permisos de asociados y documentos", async () => {
    const response = await GET(new NextRequest(URL_WITH_FILTERS));

    expect(response.status).toBe(200);
    expect(mocks.requireApiPermission).toHaveBeenNthCalledWith(1, "read", "associates");
    expect(mocks.requireApiPermission).toHaveBeenNthCalledWith(2, "read", "documents");
  });

  it("transmite todos los filtros compatibles al servicio de exportación", async () => {
    await GET(new NextRequest(URL_WITH_FILTERS));

    expect(mocks.execute).toHaveBeenCalledTimes(1);
    expect(mocks.execute).toHaveBeenCalledWith({
      search: "ana",
      membershipType: "ACTIVE",
      sort: "desc",
      advanced: expect.objectContaining({
        gender: "FEMALE",
        countryId: 1,
        universityId: 2,
        companyId: 3,
        accountStatus: "ACTIVE",
        pendingQuota: true,
        includeInactive: true,
        dateFrom: expect.any(Date),
        dateTo: expect.any(Date),
        membershipEndPersonIds: [],
      }),
    });
  });

  it("no exporta si falta el permiso de lectura", async () => {
    mocks.requireApiPermission.mockRejectedValueOnce({ status: 403 });

    const response = await GET(new NextRequest(URL_WITH_FILTERS));

    expect(response.status).toBe(403);
    expect(mocks.execute).not.toHaveBeenCalled();
  });
});
