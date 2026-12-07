import { describe, expect, it, vi } from "vitest";
import { QuotaTariffError, type TariffRecord } from "../Models/QuotaTariff";
import { QuotaTariffManagementService } from "../Services/QuotaTariffManagementService";
import type { IQuotaTariffRepository } from "../Repositories/Interfaces/IQuotaTariffRepository";

function record(overrides: Partial<TariffRecord> = {}): TariffRecord {
  return {
    id: 1,
    year: 2027,
    membershipCategory: "ACTIVO",
    variant: "STANDARD",
    amount: "150.0000",
    currency: "PEN",
    source: "SIE_ABTSO10",
    status: "ACTIVE",
    legacyYear: 2027,
    legacyColumn: "TarMontAct",
    legacyCurrency: "S/.",
    updatedAt: new Date("2026-12-03T00:00:00Z"),
    ...overrides,
  };
}

function repoWith(initial: TariffRecord[] = []) {
  const rows = [...initial];
  let nextId = Math.max(0, ...rows.map((row) => row.id)) + 1;
  const repository = {
    transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn({})),
    lockYear: vi.fn(async () => {}),
    listAll: vi.fn(async () => rows),
    findById: vi.fn(async (id: number) => rows.find((row) => row.id === id) ?? null),
    findByYear: vi.fn(async (year: number) => rows.filter((row) => row.year === year)),
    createTariff: vi.fn(async (data: Omit<TariffRecord, "id" | "updatedAt">) => {
      const row: TariffRecord = { ...data, id: nextId++, updatedAt: new Date() } as TariffRecord;
      rows.push(row);
      return row;
    }),
    updateTariff: vi.fn(async (id: number, data: Partial<TariffRecord>) => {
      const index = rows.findIndex((row) => row.id === id);
      rows[index] = { ...rows[index], ...data, updatedAt: new Date() };
      return rows[index];
    }),
    createRevision: vi.fn(async () => {}),
    createImportRun: vi.fn(async () => ({ id: 1 })),
    updateImportRun: vi.fn(async () => {}),
    listImportRuns: vi.fn(async () => ({ runs: [], total: 0 })),
    findImportRun: vi.fn(async () => null),
    createIssues: vi.fn(async () => {}),
    createAuditLog: vi.fn(async () => {}),
    countQuotasByYearLocal: vi.fn(async () => 0),
    listRevisions: vi.fn(async () => []),
    listRevisionsByYear: vi.fn(async () => []),
  };
  return { repository: repository as unknown as IQuotaTariffRepository & typeof repository, rows: () => rows };
}

const meta = { correlationId: "test-correlation" };
const actor = { id: 7 };
const now = () => new Date("2026-12-03T12:00:00Z");

describe("QuotaTariffManagementService", () => {
  it("crea una configuración anual válida con historial y auditoría", async () => {
    const { repository, rows } = repoWith();
    const service = new QuotaTariffManagementService(repository, { now, assertWrite: () => {} });
    const config = await service.createYearConfig(actor, { year: 2027, activo: "150", colaborador: "75", estudiante: "0", currency: "PEN", reason: "Carga inicial" }, meta);
    expect(config.year).toBe(2027);
    expect(config.activo).toBe("150.0000");
    expect(config.colaborador).toBe("75.0000");
    expect(config.estudiante).toBe("0.0000");
    expect(rows()).toHaveLength(3);
    expect(repository.createRevision).toHaveBeenCalledTimes(3);
    expect(repository.createAuditLog).toHaveBeenCalledTimes(1);
  });

  it("bloquea un año duplicado", async () => {
    const { repository } = repoWith([record({ year: 2027 })]);
    const service = new QuotaTariffManagementService(repository, { now, assertWrite: () => {} });
    await expect(service.createYearConfig(actor, { year: 2027, activo: "150", colaborador: null, estudiante: "0", currency: "PEN" }, meta)).rejects.toMatchObject({ code: "YEAR_ALREADY_EXISTS" });
  });

  it("permite crear operativas cuando el año solo tiene EG inerte", async () => {
    const { repository, rows } = repoWith([record({ year: 2027, membershipCategory: "EG", variant: "OTHER", status: "INERT", amount: "0.0000" })]);
    const service = new QuotaTariffManagementService(repository, { now, assertWrite: () => {} });
    await service.createYearConfig(actor, { year: 2027, activo: "150", colaborador: null, estudiante: "0", currency: "PEN" }, meta);
    expect(rows().filter((row) => row.membershipCategory !== "EG")).toHaveLength(2);
  });

  it("rechaza colaborador mayor que Activo", async () => {
    const { repository } = repoWith();
    const service = new QuotaTariffManagementService(repository, { now, assertWrite: () => {} });
    await expect(service.createYearConfig(actor, { year: 2027, activo: "150", colaborador: "200", estudiante: "0", currency: "PEN" }, meta)).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  it("rechaza Activo en cero y estudiante negativo", async () => {
    const { repository } = repoWith();
    const service = new QuotaTariffManagementService(repository, { now, assertWrite: () => {} });
    await expect(service.createYearConfig(actor, { year: 2027, activo: "0", colaborador: null, estudiante: "0", currency: "PEN" }, meta)).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(service.createYearConfig(actor, { year: 2027, activo: "150", colaborador: null, estudiante: "-1", currency: "PEN" }, meta)).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  it("rechaza moneda no permitida en mantenimiento manual", async () => {
    const { repository } = repoWith();
    const service = new QuotaTariffManagementService(repository, { now, assertWrite: () => {} });
    await expect(service.createYearConfig(actor, { year: 2027, activo: "150", colaborador: null, estudiante: "0", currency: "USD" as never }, meta)).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  it("actualiza y retira el colaborador cuando se deja vacío", async () => {
    const { repository, rows } = repoWith([
      record({ id: 1, year: 2027, variant: "STANDARD" }),
      record({ id: 2, year: 2027, variant: "COLLABORATOR", amount: "75.0000" }),
      record({ id: 3, year: 2027, membershipCategory: "ESTUDIANTE", variant: "STUDENT", amount: "0.0000" }),
    ]);
    const service = new QuotaTariffManagementService(repository, { now, assertWrite: () => {} });
    const config = await service.updateYearConfig(actor, { year: 2027, activo: "160", colaborador: null, estudiante: "0", currency: "PEN", reason: "Ajuste", expectedUpdatedAt: "2026-12-03T00:00:00.000Z" }, meta);
    expect(config.activo).toBe("160.0000");
    expect(rows().find((row) => row.variant === "COLLABORATOR")?.status).toBe("RETIRED");
    expect(repository.createRevision).toHaveBeenCalled();
  });

  it("detecta actualización concurrente con expectedUpdatedAt distinto", async () => {
    const { repository } = repoWith([record({ id: 1, year: 2027, updatedAt: new Date("2026-12-01T00:00:00Z") })]);
    const service = new QuotaTariffManagementService(repository, { now, assertWrite: () => {} });
    await expect(service.updateYearConfig(actor, { year: 2027, activo: "160", colaborador: null, estudiante: "0", currency: "PEN", expectedUpdatedAt: "2026-12-02T00:00:00.000Z" }, meta)).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("retira solo un año futuro y sin cuotas locales", async () => {
    const { repository } = repoWith([record({ id: 1, year: 2027 })]);
    const service = new QuotaTariffManagementService(repository, { now, assertWrite: () => {} });
    const config = await service.retireYearConfig(actor, 2027, "No se usará", meta);
    expect(config.status).toBe("RETIRED");

    await expect(service.retireYearConfig(actor, 2026, "Año actual", meta)).rejects.toMatchObject({ code: "CONFLICT" });

    repository.countQuotasByYearLocal.mockResolvedValueOnce(5);
    await expect(service.retireYearConfig(actor, 2028, "Con cuotas", meta)).rejects.toMatchObject({ code: "IN_USE" });
  });

  it("no permite editar ni retirar EG inerte", async () => {
    const { repository } = repoWith([record({ id: 9, year: 2027, membershipCategory: "EG", variant: "OTHER", status: "INERT", amount: "0.0000" })]);
    const service = new QuotaTariffManagementService(repository, { now, assertWrite: () => {} });
    await expect(service.updateSingleTariff(actor, 9, { amount: "1", reason: "Intento" }, meta)).rejects.toMatchObject({ code: "EG_NOT_EDITABLE" });
    await expect(service.retireSingleTariff(actor, 9, "Intento", meta)).rejects.toMatchObject({ code: "EG_NOT_EDITABLE" });
  });

  it("respeta el flag de escritura deshabilitado", async () => {
    const { repository } = repoWith();
    const service = new QuotaTariffManagementService(repository, {
      now,
      assertWrite: () => { throw new QuotaTariffError("La escritura de tarifas está deshabilitada.", "WRITE_DISABLED", 503); },
    });
    await expect(service.createYearConfig(actor, { year: 2027, activo: "150", colaborador: null, estudiante: "0", currency: "PEN" }, meta)).rejects.toMatchObject({ code: "WRITE_DISABLED" });
  });
});
