import { Gender } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  appFindMany: vi.fn(),
  sieFindMany: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    membershipApplication: { findMany: mocks.appFindMany },
    sieAssociateRecord: { findMany: mocks.sieFindMany },
  },
}));

import { ExportAsociadosService } from "../Services/ExportAsociadosService";

function v2Row() {
  return {
    id: 1,
    affiliateType: "ACTIVE",
    documentType: "DNI",
    documentNumber: "12345678",
    email: "ana@iimp.org",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-02T00:00:00.000Z"),
    draftData: null,
    payments: [],
    documents: [],
    approvals: [],
    validations: [],
    person: {
      firstName: "Ana",
      paternalLastName: "Perez",
      maternalLastName: null,
      documentType: "DNI",
      documentNumber: "12345678",
      associateCode: "A-00041",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      user: {
        status: "ACTIVE",
        email: "ana@iimp.org",
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        role: null,
      },
      contacts: [],
      sieAssociateRecords: [{ externalCode: "06268", category: { mappedAffiliateType: "ACTIVE" } }],
      applications: [],
    },
  };
}

function historicalRow() {
  return {
    id: 9,
    externalCode: "00225",
    updatedAt: new Date("2026-02-01T00:00:00.000Z"),
    sourceType: "A",
    sourceDescription: "Activo",
    category: { mappedAffiliateType: "ACTIVE", code: "A", name: "Activo" },
    person: {
      firstName: "Luis",
      paternalLastName: "Quispe",
      maternalLastName: null,
      documentType: "DNI",
      documentNumber: "87654321",
      associateCode: "A-00042",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      user: { email: "luis@iimp.org", status: "ACTIVE", role: null },
      contacts: [],
    },
  };
}

describe("ExportAsociadosService — filtros y códigos", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.appFindMany.mockResolvedValue([]);
    mocks.sieFindMany.mockResolvedValue([]);
  });

  it("aplica los filtros avanzados en las dos fuentes", async () => {
    const advanced = {
      gender: Gender.FEMALE,
      countryId: 1,
      pendingQuota: true,
    };

    await new ExportAsociadosService().getRecords({
      search: "ana",
      membershipType: "ACTIVE",
      sort: "desc",
      advanced,
    });

    const v2Where = mocks.appFindMany.mock.calls[0]?.[0]?.where;
    expect(v2Where).toMatchObject({
      affiliateType: "ACTIVE",
      person: expect.objectContaining({
        gender: Gender.FEMALE,
        addresses: { some: { countryId: 1 } },
        quotas: { some: { concept: "CUOTA", accountingStatus: "PENDIENTE", financialStatus: { not: "DESCONOCIDA" }, NOT: { financialDataQuality: { path: ["saldoConsistente"], equals: false } } } },
      }),
    });

    const historicalWhere = mocks.sieFindMany.mock.calls[0]?.[0]?.where;
    expect(historicalWhere).toMatchObject({
      category: { code: "A" },
      person: expect.objectContaining({
        gender: Gender.FEMALE,
        addresses: { some: { countryId: 1 } },
        quotas: { some: { concept: "CUOTA", accountingStatus: "PENDIENTE", financialStatus: { not: "DESCONOCIDA" }, NOT: { financialDataQuality: { path: ["saldoConsistente"], equals: false } } } },
      }),
    });
  });

  it("separa el código institucional del código interno en el Excel", async () => {
    mocks.appFindMany.mockResolvedValue([v2Row()]);

    const [record] = await new ExportAsociadosService().getRecords({ sort: "desc" });

    expect(record.values["Código Institucional"]).toBe("06268");
    expect(record.values["Código Interno"]).toBe("A-00041");
  });

  it("usa el código externo SIE en históricos y conserva ceros a la izquierda", async () => {
    mocks.sieFindMany.mockResolvedValue([historicalRow()]);

    const [record] = await new ExportAsociadosService().getRecords({ sort: "desc" });

    expect(record.values["Código Institucional"]).toBe("00225");
    expect(record.values["Código Interno"]).toBe("A-00042");
  });
});
