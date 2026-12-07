import { describe, expect, it, vi } from "vitest";
import type { LegacyTariffRow, TariffRecord } from "../Models/QuotaTariff";
import { QuotaTariffImportService } from "../Services/QuotaTariffImportService";
import type { IQuotaTariffRepository } from "../Repositories/Interfaces/IQuotaTariffRepository";

function sourceRow(overrides: Partial<LegacyTariffRow> = {}): LegacyTariffRow {
  return {
    year: 2026,
    amountActivo: "150.0000",
    currencyActivo: "S/.",
    amountColaborador: "75.0000",
    currencyColaborador: "S/.",
    amountEstudiante: "0.0000",
    currencyEstudiante: "S/.",
    amountEg: "0.0000",
    currencyEg: "S/.",
    ...overrides,
  };
}

function record(overrides: Partial<TariffRecord> = {}): TariffRecord {
  return {
    id: 1,
    year: 2026,
    membershipCategory: "ACTIVO",
    variant: "STANDARD",
    amount: "150.0000",
    currency: "PEN",
    source: "SIE_ABTSO10",
    status: "ACTIVE",
    legacyYear: 2026,
    legacyColumn: "TarMontAct",
    legacyCurrency: "S/.",
    updatedAt: new Date("2026-12-03T00:00:00Z"),
    ...overrides,
  };
}

function importRepo(initial: TariffRecord[] = []) {
  const rows = [...initial];
  let nextId = Math.max(0, ...rows.map((row) => row.id)) + 1;
  let nextRun = 1;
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
    createImportRun: vi.fn(async () => ({ id: nextRun++ })),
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

const meta = { correlationId: "test-import" };
const actor = { id: 7 };

describe("QuotaTariffImportService", () => {
  it("previsualiza sin escribir", async () => {
    const { repository } = importRepo();
    const source = { fetchLegacyTariffs: vi.fn(async () => [sourceRow()]) };
    const service = new QuotaTariffImportService(repository, source, { assertEnabled: () => {}, assertWrite: () => {} });
    const preview = await service.preview();
    expect(preview.counts.INSERT).toBe(4);
    expect(preview.normalizedTariffs).toBe(4);
    expect(preview.issues).toHaveLength(0);
    expect(repository.createTariff).not.toHaveBeenCalled();
    expect(repository.createImportRun).not.toHaveBeenCalled();
  });

  it("importa y es idempotente en una segunda corrida", async () => {
    const { repository, rows } = importRepo();
    const source = { fetchLegacyTariffs: vi.fn(async () => [sourceRow()]) };
    const service = new QuotaTariffImportService(repository, source, { assertEnabled: () => {}, assertWrite: () => {} });

    const first = await service.execute(actor, meta);
    expect(first.rowsInserted).toBe(4);
    expect(first.status).toBe("SUCCEEDED");
    expect(rows()).toHaveLength(4);

    const second = await service.execute(actor, meta);
    expect(second.rowsInserted).toBe(0);
    expect(second.rowsUpdated).toBe(0);
    expect(second.rowsUnchanged).toBe(4);
    expect(rows()).toHaveLength(4);
  });

  it("no sobrescribe una modificación manual y la reporta como conflicto", async () => {
    const { repository, rows } = importRepo([record({ source: "MANUAL", amount: "155.0000" })]);
    const source = { fetchLegacyTariffs: vi.fn(async () => [sourceRow()]) };
    const service = new QuotaTariffImportService(repository, source, { assertEnabled: () => {}, assertWrite: () => {} });
    const result = await service.execute(actor, meta);
    expect(result.conflicts).toBe(1);
    expect(result.rowsInserted).toBe(3);
    expect(rows().find((row) => row.id === 1)?.amount).toBe("155.0000");
  });

  it("detecta reimportación con datos modificados", async () => {
    const { repository } = importRepo([record({ amount: "140.0000" })]);
    const source = { fetchLegacyTariffs: vi.fn(async () => [sourceRow({ amountActivo: "160.0000" })]) };
    const service = new QuotaTariffImportService(repository, source, { assertEnabled: () => {}, assertWrite: () => {} });
    const result = await service.execute(actor, meta);
    expect(result.rowsUpdated).toBe(1);
    expect(repository.updateTariff).toHaveBeenCalled();
  });

  it("no elimina tarifas locales ausentes en el origen", async () => {
    const { repository, rows } = importRepo([record({ id: 99, year: 2025 })]);
    const source = { fetchLegacyTariffs: vi.fn(async () => [sourceRow()]) };
    const service = new QuotaTariffImportService(repository, source, { assertEnabled: () => {}, assertWrite: () => {} });
    const result = await service.execute(actor, meta);
    expect(result.rowsInserted).toBe(4);
    expect(rows().some((row) => row.id === 99)).toBe(true);
  });

  it("preserva EG como inerte", async () => {
    const { repository, rows } = importRepo();
    const source = { fetchLegacyTariffs: vi.fn(async () => [sourceRow({ amountEg: "0.0000" })]) };
    const service = new QuotaTariffImportService(repository, source, { assertEnabled: () => {}, assertWrite: () => {} });
    await service.execute(actor, meta);
    expect(rows().find((row) => row.membershipCategory === "EG")?.status).toBe("INERT");
  });

  it("marca la corrida como FAILED y hace rollback si falla la transacción", async () => {
    const { repository } = importRepo();
    repository.transaction.mockRejectedValueOnce(new Error("fallo simulado"));
    const source = { fetchLegacyTariffs: vi.fn(async () => [sourceRow()]) };
    const service = new QuotaTariffImportService(repository, source, { assertEnabled: () => {}, assertWrite: () => {} });
    await expect(service.execute(actor, meta)).rejects.toMatchObject({ code: "INTERNAL" });
    expect(repository.updateImportRun).toHaveBeenCalledWith(1, expect.objectContaining({ status: "FAILED" }));
    expect(repository.createIssues).toHaveBeenCalled();
  });

  it("no crea corrida si la fuente no está disponible", async () => {
    const { repository } = importRepo();
    const source = { fetchLegacyTariffs: vi.fn(async () => { throw new Error("sin conexión"); }) };
    const service = new QuotaTariffImportService(repository, source, { assertEnabled: () => {}, assertWrite: () => {} });
    await expect(service.execute(actor, meta)).rejects.toThrow("sin conexión");
    expect(repository.createImportRun).not.toHaveBeenCalled();
  });

  it("respeta el flag de escritura deshabilitado", async () => {
    const { repository } = importRepo();
    const source = { fetchLegacyTariffs: vi.fn(async () => [sourceRow()]) };
    const service = new QuotaTariffImportService(repository, source, {
      assertWrite: () => { throw new Error("WRITE_DISABLED"); },
    });
    await expect(service.execute(actor, meta)).rejects.toThrow("WRITE_DISABLED");
  });
});
