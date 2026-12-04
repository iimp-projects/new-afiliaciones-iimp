import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requirePermission: vi.fn(),
  appFindMany: vi.fn(),
  appCount: vi.fn(),
  sieFindMany: vi.fn(),
  quotaGroupBy: vi.fn(),
  sieProfileGet: vi.fn(),
}));

vi.mock("@/modules/auth/context/service", () => ({
  contextService: { requirePermission: mocks.requirePermission },
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    membershipApplication: {
      findMany: mocks.appFindMany,
      count: mocks.appCount,
    },
    sieAssociateRecord: {
      findMany: mocks.sieFindMany,
    },
    associateQuota: {
      groupBy: mocks.quotaGroupBy,
    },
  },
}));
vi.mock("../Services/AssociateSieProfileService", () => ({
  associateSieProfileService: { getByPersonId: mocks.sieProfileGet },
}));
vi.mock("@/modules/shared/Services/S3StorageService", () => ({
  S3StorageService: class {
    async getPresignedApplicationDocumentUrl() {
      return "https://presigned.example";
    }
  },
}));

import { fetchAsociadosAction } from "../Actions/asociados.actions";

function sieWhereForLastCall() {
  return (mocks.sieFindMany.mock.calls.at(-1)?.[0] as { where?: Record<string, unknown> })?.where ?? {};
}

describe("fetchAsociadosAction — gate del directorio", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePermission.mockResolvedValue(undefined);
    mocks.appFindMany.mockResolvedValue([]);
    mocks.appCount.mockResolvedValue(0);
    mocks.sieFindMany.mockResolvedValue([]);
    mocks.quotaGroupBy.mockResolvedValue([]);
    mocks.sieProfileGet.mockResolvedValue({ registered: false, checkedAt: "2026-12-04T00:00:00.000Z" });
  });

  it("exige read:associates (no read:memberships) para listar el directorio", async () => {
    const result = await fetchAsociadosAction({ page: 1, pageSize: 12 });

    expect(mocks.requirePermission).toHaveBeenCalledWith("read", "associates");
    expect(mocks.requirePermission).not.toHaveBeenCalledWith("read", "memberships");
    expect(result).toMatchObject({ success: true, data: [], total: 0 });
  });

  it("permite el listado a un rol con read:associates (COMITÉ) y lo bloquea si se deniega el permiso", async () => {
    mocks.requirePermission.mockResolvedValue(undefined);
    await expect(fetchAsociadosAction({})).resolves.toMatchObject({ success: true });

    mocks.requirePermission.mockRejectedValue(new Error("Permiso denegado"));
    await expect(fetchAsociadosAction({})).resolves.toMatchObject({ success: false });
  });

  it("mantiene los filtros de elegibilidad histórica siempre como AND", async () => {
    await fetchAsociadosAction({});
    const where = sieWhereForLastCall();

    expect(where.provider).toBe("SIE");
    expect(where.linkStatus).toBe("LINKED");
    expect(where.category).toMatchObject({ code: { in: ["A", "E", "V", "H", "T", "X", "R", "U", "F"] } });
    expect(where.person).toMatchObject({
      deletedAt: null,
      applications: { none: { status: "COMPLETED", deletedAt: null } },
    });
    expect(where.OR).toBeUndefined();
  });

  it("compone la búsqueda histórica numérica con OR (código y documento), no con AND", async () => {
    await fetchAsociadosAction({ search: "08200623" });
    const where = sieWhereForLastCall();

    // El bug previo ponía externalCode como AND directo y el search dentro de person.OR.
    expect(where.externalCode).toBeUndefined();
    expect(where.OR).toBeDefined();
    const or = where.OR as Record<string, unknown>[];
    expect(or).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ externalCode: expect.objectContaining({ contains: "08200623" }) }),
        expect.objectContaining({ person: expect.objectContaining({ documentNumber: expect.objectContaining({ contains: "08200623" }) }) }),
        expect.objectContaining({ person: expect.objectContaining({ associateCode: expect.objectContaining({ contains: "08200623" }) }) }),
      ])
    );
    // Un termino numerico no une nombres: evita joins innecesarios.
    expect(or.some((condition) => (condition.person as Record<string, unknown> | undefined)?.firstName)).toBe(false);
  });

  it("compone la búsqueda histórica por nombres y correo con OR", async () => {
    await fetchAsociadosAction({ search: "ana" });
    const where = sieWhereForLastCall();
    const or = where.OR as Record<string, unknown>[];

    expect(or).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ person: expect.objectContaining({ firstName: expect.objectContaining({ contains: "ana" }) }) }),
        expect.objectContaining({ person: expect.objectContaining({ paternalLastName: expect.objectContaining({ contains: "ana" }) }) }),
        expect.objectContaining({ person: expect.objectContaining({ associateCode: expect.objectContaining({ contains: "ana" }) }) }),
      ])
    );
  });

  it("la búsqueda por código institucional se resuelve por OR sin exigir coincidencia en persona", async () => {
    await fetchAsociadosAction({ search: "00225" });
    const where = sieWhereForLastCall();
    const or = where.OR as Record<string, unknown>[];
    expect(or).toEqual(expect.arrayContaining([expect.objectContaining({ externalCode: expect.objectContaining({ contains: "00225" }) })]));
    expect(where.externalCode).toBeUndefined();
  });

  it("aplica cuota pendiente y fin de membresía en el directorio", async () => {
    mocks.quotaGroupBy.mockResolvedValue([
      { personId: 7, _max: { periodEnd: new Date("2026-06-30T00:00:00.000Z") } },
      { personId: 8, _max: { periodEnd: new Date("2025-01-01T00:00:00.000Z") } },
    ]);

    await fetchAsociadosAction({ pendiente: "si", finDesde: "2026-01-01", finHasta: "2026-12-31" });

    expect(mocks.quotaGroupBy).toHaveBeenCalledTimes(1);
    expect(sieWhereForLastCall().person).toMatchObject({
      id: { in: [7] },
      quotas: { some: { concept: "CUOTA", accountingStatus: "PENDIENTE" } },
    });
  });

  it("enriquece la card histórica desde SIE cuando no hay cuotas locales (caso 12617)", async () => {
    mocks.sieFindMany
      .mockResolvedValueOnce([{ id: 100, personId: 13244, updatedAt: new Date("2026-11-22T00:00:00.000Z") }])
      .mockResolvedValueOnce([{
        id: 100,
        externalCode: "12617",
        updatedAt: new Date("2026-11-22T00:00:00.000Z"),
        sourceType: "A",
        sourceDescription: "SIE",
        category: { code: "A", name: "Activo", mappedAffiliateType: "ACTIVE" },
        person: {
          id: 13244, firstName: "Caso", paternalLastName: "Diecisiete", maternalLastName: null,
          documentType: "DNI", documentNumber: "76910439", createdAt: new Date("2026-11-22T00:00:00.000Z"),
          deletedAt: null, user: null, quotas: [], contacts: [], academicInfos: [], employmentInfos: [],
          professionalExperiences: [], addresses: [], nationality: null, applications: [],
        },
      }]);
    mocks.sieProfileGet.mockResolvedValue({
      registered: true,
      checkedAt: "2026-12-04T00:00:00.000Z",
      quotas: [
        { concepto: "INSCRIPCION", numero: null, monto: 150, moneda: "S/", anno: 2026, tipo: "Activo", estadoContable: "Facturado", fechaPago: "2026-11-22", fechaInicio: "", fechaFin: "", docGSer: "F001", docGNro: "1" },
        { concepto: "CUOTA", numero: 1, monto: 150, moneda: "S/", anno: 2026, tipo: "Activo", estadoContable: "Facturado", fechaPago: "2026-11-22", fechaInicio: "2026-11-20", fechaFin: "2027-11-19", docGSer: "F001", docGNro: "1" },
      ],
    });

    const result = await fetchAsociadosAction({ page: 1, pageSize: 8 });

    expect(mocks.sieProfileGet).toHaveBeenCalledWith(13244);
    expect(result.data[0].person?.quotas).toEqual([
      expect.objectContaining({ concept: "INSCRIPCION", amount: "150", currency: "S/", accountingStatus: "FACTURADO", paidAt: new Date("2026-11-22"), institutionalCode: "12617" }),
      expect.objectContaining({ concept: "CUOTA", periodStart: new Date("2026-11-20"), periodEnd: new Date("2027-11-19") }),
    ]);
  });
});
