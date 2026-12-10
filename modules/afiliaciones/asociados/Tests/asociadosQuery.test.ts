import { Gender, QuotaAccountingStatus, QuotaConcept, UserStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";
import {
  buildHistoricalWhere,
  buildV2Where,
  classifyAssociateSearch,
  compareByFirstQuotaDate,
  dedupeByPersonId,
  filterMembershipEndPersonIds,
  paginateAssociateEntries,
  resolveFirstQuotaDate,
} from "../Services/asociadosQuery";

const advanced = {
  gender: Gender.FEMALE,
  countryId: 1,
  universityId: 12,
  companyId: 34,
  accountStatus: UserStatus.ACTIVE,
  dateFrom: new Date("2026-01-01T00:00:00.000Z"),
  dateTo: new Date("2026-01-31T23:59:59.999Z"),
};

describe("asociadosQuery — filtros avanzados", () => {
  it("mapea los filtros avanzados en la consulta V2", () => {
    const where = buildV2Where("ana", "ACTIVE", advanced);
    expect(where.person).toMatchObject({
      gender: Gender.FEMALE,
      addresses: { some: { countryId: 1 } },
      academicInfos: { some: { universityId: 12 } },
      employmentInfos: { some: { companyId: 34 } },
      user: { status: UserStatus.ACTIVE },
    });
    expect(where.updatedAt).toEqual({ gte: advanced.dateFrom, lte: advanced.dateTo });
    expect(where.affiliateType).toBe("ACTIVE");
  });

  it("mapea los mismos filtros en la consulta histórica", () => {
    const where = buildHistoricalWhere(undefined, "STUDENT", advanced);
    expect(where.person).toMatchObject({
      gender: Gender.FEMALE,
      addresses: { some: { countryId: 1 } },
      academicInfos: { some: { universityId: 12 } },
      employmentInfos: { some: { companyId: 34 } },
      user: { status: UserStatus.ACTIVE },
    });
    expect(where.updatedAt).toEqual({ gte: advanced.dateFrom, lte: advanced.dateTo });
    expect(where.category).toEqual({ code: "E" });
  });

  it("incluye todas las categorías por defecto y filtra por estado institucional", () => {
    expect(buildHistoricalWhere().category).toEqual({ code: { in: ["A", "E", "V", "H", "T", "X", "R", "U", "F"] } });
    expect(buildHistoricalWhere(undefined, "ALL", { institutionalStatus: "ACTIVE" }).category).toEqual({ code: { in: ["A", "E", "V", "H", "T"] } });
    expect(buildHistoricalWhere(undefined, "ALL", { institutionalStatus: "INACTIVE" }).category).toEqual({ code: { in: ["X", "R", "U", "F"] } });
  });

  it("no agrega filtros cuando no se envían", () => {
    expect(buildV2Where()).not.toHaveProperty("person");
    expect(buildHistoricalWhere().person).toMatchObject({ deletedAt: null });
  });

  it("filtra por cuota pendiente en ambas fuentes", () => {
    const conPendiente = { pendingQuota: true };
    const esperado = { some: { concept: QuotaConcept.CUOTA, accountingStatus: QuotaAccountingStatus.PENDIENTE } };
    expect(buildV2Where(undefined, "ALL", conPendiente).person).toMatchObject({ quotas: esperado });
    expect(buildHistoricalWhere(undefined, "ALL", conPendiente).person).toMatchObject({ quotas: esperado });

    const sinPendiente = { pendingQuota: false };
    const esperadoSin = { none: { concept: QuotaConcept.CUOTA, accountingStatus: QuotaAccountingStatus.PENDIENTE } };
    expect(buildV2Where(undefined, "ALL", sinPendiente).person).toMatchObject({ quotas: esperadoSin });
  });

  it("acota por las personas cuyo fin de membresía cae en el rango", () => {
    const filters = { membershipEndPersonIds: [7, 9] };
    expect(buildV2Where(undefined, "ALL", filters).person).toMatchObject({ id: { in: [7, 9] } });
    expect(buildHistoricalWhere(undefined, "ALL", filters).person).toMatchObject({ id: { in: [7, 9] } });
  });

  it("filtra el fin de membresía dentro del rango y descarta nulos", () => {
    const groups = [
      { personId: 1, periodEnd: new Date("2026-06-30T00:00:00.000Z") },
      { personId: 2, periodEnd: new Date("2025-12-31T00:00:00.000Z") },
      { personId: null, periodEnd: new Date("2026-06-30T00:00:00.000Z") },
      { personId: 3, periodEnd: null },
    ];
    expect(
      filterMembershipEndPersonIds(groups, new Date("2026-01-01T00:00:00.000Z"), new Date("2026-12-31T23:59:59.999Z")),
    ).toEqual([1]);
  });
});

describe("asociadosQuery — búsqueda integral", () => {
  it("clasifica el término sin recortar ceros a la izquierda", () => {
    expect(classifyAssociateSearch("00225")).toEqual({ value: "00225", kind: "DIGITS", numeric: 225 });
    expect(classifyAssociateSearch("A-00041")).toEqual({ value: "A-00041", kind: "TEXT", numeric: null });
    expect(classifyAssociateSearch("ana@iimp.org")).toMatchObject({ kind: "EMAIL" });
    expect(classifyAssociateSearch("  PEREZ  ")).toMatchObject({ value: "PEREZ", kind: "TEXT" });
  });

  it("busca por documento, código local e institucional sin unir nombres en términos numéricos", () => {
    const where = buildV2Where("08200623");
    const or = (where.OR ?? []) as Record<string, any>[];

    expect(or).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ documentNumber: { contains: "08200623" } }),
        expect.objectContaining({ person: expect.objectContaining({ documentNumber: { contains: "08200623" } }) }),
        expect.objectContaining({ person: expect.objectContaining({ associateCode: { contains: "08200623", mode: "insensitive" } }) }),
        expect.objectContaining({
          person: expect.objectContaining({
            sieAssociateRecords: expect.objectContaining({
              some: expect.objectContaining({ linkStatus: "LINKED", externalCode: { contains: "08200623" } }),
            }),
          }),
        }),
        expect.objectContaining({ associateIntegration: { externalAssociateCode: 8200623 } }),
      ]),
    );
    expect(or.some((condition) => condition.person?.firstName)).toBe(false);
  });

  it("conserva ceros a la izquierda en el código institucional histórico", () => {
    const where = buildHistoricalWhere("00225");
    const or = (where.OR ?? []) as Record<string, any>[];

    expect(or).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ externalCode: { contains: "00225" } }),
        expect.objectContaining({ person: expect.objectContaining({ documentNumber: { contains: "00225" } }) }),
        expect.objectContaining({ person: expect.objectContaining({ associateCode: { contains: "00225", mode: "insensitive" } }) }),
      ]),
    );
  });

  it("busca por nombres, apellidos y código interno en un término de texto", () => {
    const where = buildV2Where("A-00041");
    const or = (where.OR ?? []) as Record<string, any>[];

    expect(or).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ person: expect.objectContaining({ associateCode: { contains: "A-00041", mode: "insensitive" } }) }),
        expect.objectContaining({ person: expect.objectContaining({ firstName: { contains: "A-00041", mode: "insensitive" } }) }),
        expect.objectContaining({ person: expect.objectContaining({ paternalLastName: { contains: "A-00041", mode: "insensitive" } }) }),
        expect.objectContaining({ person: expect.objectContaining({ maternalLastName: { contains: "A-00041", mode: "insensitive" } }) }),
      ]),
    );
  });

  it("busca por correo sin unir códigos ni nombres cuando el término es un email", () => {
    const where = buildHistoricalWhere("ana@iimp.org");
    const or = (where.OR ?? []) as Record<string, any>[];

    expect(or).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          person: expect.objectContaining({
            contacts: { some: { email: { contains: "ana@iimp.org", mode: "insensitive" } } },
          }),
        }),
        expect.objectContaining({
          person: expect.objectContaining({
            user: { email: { contains: "ana@iimp.org", mode: "insensitive" } },
          }),
        }),
      ]),
    );
    expect(or.some((condition) => condition.externalCode)).toBe(false);
  });

  it("la consulta histórica excluye postulaciones completadas (sin duplicar fuentes)", () => {
    expect(buildHistoricalWhere().person).toMatchObject({
      deletedAt: null,
      applications: { none: { status: "COMPLETED", deletedAt: null } },
    });
  });
});

describe("asociadosQuery — deduplicación y paginación", () => {
  it("deja un registro por persona (el primero, ya ordenado)", () => {
    expect(
      dedupeByPersonId([
        { personId: 1, id: 10 },
        { personId: 1, id: 11 },
        { personId: 2, id: 12 },
        { personId: null, id: 13 },
      ]),
    ).toEqual([
      { personId: 1, id: 10 },
      { personId: 2, id: 12 },
      { personId: null, id: 13 },
    ]);
  });

  it("pagina sin alterar el total y normaliza valores inválidos", () => {
    const entries = [1, 2, 3, 4, 5];
    expect(paginateAssociateEntries(entries, 2, 2)).toEqual({ total: 5, page: 2, pageSize: 2, entries: [3, 4] });
    expect(paginateAssociateEntries(entries, 0, 0)).toEqual({ total: 5, page: 1, pageSize: 8, entries: [1, 2, 3, 4, 5] });
  });
});

describe("asociadosQuery — orden por primera cuota", () => {
  it("resuelve la fecha de la primera cuota priorizando inicio del periodo, pago y año", () => {
    expect(resolveFirstQuotaDate({ periodStart: "2026-03-01", paidAt: "2026-04-01", year: 2025 })?.toISOString()).toBe("2026-03-01T00:00:00.000Z");
    expect(resolveFirstQuotaDate({ periodStart: null, paidAt: "2026-04-01", year: 2025 })?.toISOString()).toBe("2026-04-01T00:00:00.000Z");
    expect(resolveFirstQuotaDate({ periodStart: null, paidAt: null, year: 2019 })?.toISOString()).toBe("2019-01-01T00:00:00.000Z");
    expect(resolveFirstQuotaDate(null)).toBeNull();
  });

  it("ordena por la primera cuota más reciente y deja sin fecha al final", () => {
    const entries = [
      { id: 1, firstQuotaDate: new Date("2020-01-01"), updatedAt: new Date("2026-01-01") },
      { id: 2, firstQuotaDate: new Date("2024-06-01"), updatedAt: new Date("2024-01-01") },
      { id: 3, firstQuotaDate: null, updatedAt: new Date("2026-05-01") },
      { id: 4, firstQuotaDate: new Date("2022-01-01"), updatedAt: new Date("2022-01-01") },
    ];
    expect([...entries].sort((left, right) => compareByFirstQuotaDate(left, right, "desc")).map((entry) => entry.id)).toEqual([2, 4, 1, 3]);
    expect([...entries].sort((left, right) => compareByFirstQuotaDate(left, right, "asc")).map((entry) => entry.id)).toEqual([1, 4, 2, 3]);
  });
});
