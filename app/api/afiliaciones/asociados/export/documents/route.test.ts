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
  ExportAsociadosService: class {},
}));

vi.mock("@/modules/afiliaciones/asociados/Services/AsociadosDocumentsZipService", () => ({
  AsociadosDocumentsZipService: class {
    execute = mocks.execute;
  },
}));

import { GET } from "./route";

const URL_WITH_FILTERS =
  "http://localhost/api/afiliaciones/asociados/export/documents?q=ana&type=STUDENT&sort=asc" +
  "&gender=FEMALE&country=1&pendiente=no&finDesde=2026-01-01&finHasta=2026-12-31";

describe("GET /api/afiliaciones/asociados/export/documents", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireApiPermission.mockResolvedValue(undefined);
    mocks.groupBy.mockResolvedValue([]);
    mocks.execute.mockResolvedValue({
      buffer: Buffer.from("zip"),
      fileName: "Asociados.zip",
      expedientes: 2,
      documents: 3,
    });
  });

  it("aplica los mismos filtros que el directorio", async () => {
    const response = await GET(new NextRequest(URL_WITH_FILTERS));

    expect(response.status).toBe(200);
    expect(mocks.execute).toHaveBeenCalledWith({
      search: "ana",
      membershipType: "STUDENT",
      sort: "asc",
      advanced: expect.objectContaining({
        gender: "FEMALE",
        countryId: 1,
        pendingQuota: false,
        membershipEndPersonIds: [],
      }),
    });
    expect(response.headers.get("X-Asociados-Exportados")).toBe("2");
    expect(response.headers.get("X-Documentos-Exportados")).toBe("3");
  });

  it("exige los mismos permisos que la exportación Excel", async () => {
    await GET(new NextRequest(URL_WITH_FILTERS));

    expect(mocks.requireApiPermission).toHaveBeenNthCalledWith(1, "read", "associates");
    expect(mocks.requireApiPermission).toHaveBeenNthCalledWith(2, "read", "documents");
  });
});
