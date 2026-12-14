import { describe, expect, it, vi } from "vitest";
import { ManualPaymentCoverageService } from "../Services/ManualPaymentCoverageService";
import { isQuotaCovered } from "@/modules/afiliaciones/carnet/Services/cardData";

function harness(eligible = true, quotaMatches: Array<{ sourceKey: string; quotaNumber: number | null }> = []) {
  const rows = new Map<string, Record<string, unknown>>();
  const db = {
    manualPaymentCoverage: {
      findUnique: async ({ where }: { where: { coverageKey: string } }) => rows.get(where.coverageKey) ?? null,
      findFirst: async ({ where }: { where: { personId: number; concept: string; year: number; currency: string } }) =>
        [...rows.values()].find((row) => row.personId === where.personId && row.concept === where.concept && row.year === where.year && row.currency === where.currency) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => { rows.set(String(data.coverageKey), data); return data; },
      findMany: async ({ where }: { where: { personId: number; status: string } }) =>
        [...rows.values()].filter((row) => row.personId === where.personId && row.status === where.status),
    },
    person: {
      findUnique: async () => ({
        associateCode: "00212",
        sieAssociateRecords: [
          { externalCode: "00212", linkStatus: "LINKED", sourceType: "A", vigente: true, category: { code: "A", mappedAffiliateType: "ACTIVE" } },
        ],
      }),
    },
    associateQuota: {
      findMany: async () => quotaMatches,
      findFirst: async () => null,
      findUnique: async () => null,
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data),
    },
  };
  const syncCategory = vi.fn(async () => undefined);
  const issue = vi.fn(async () => ({ created: issue.mock.calls.length === 1 }));
  const service = new ManualPaymentCoverageService({
    db: db as never,
    syncCategory: syncCategory as never,
    resolveEligibility: (async () => ({ eligible })) as never,
    issue: issue as never,
  });
  return { service, rows, syncCategory, issue, db };
}

const input = {
  personId: 5,
  documentType: "DNI",
  documentNumber: "12345678",
  paymentId: 99,
  voucher: 4523,
  membershipType: "Activo",
  services: [
    { concept: "INSCRIPCION" as const, anno: 2026, monto: 150, moneda: "S/", fechaInicio: null, fechaFin: null },
    { concept: "CUOTA" as const, anno: 2026, monto: 150, moneda: "S/", fechaInicio: "2026-12-07", fechaFin: "2027-12-06" },
  ],
};

describe("ManualPaymentCoverageService", () => {
  it("persiste cobertura idempotente, sincroniza categoría y emite carnet", async () => {
    const { service, rows, syncCategory, issue, db } = harness(true);

    const first = await service.apply(input);
    expect(first).toMatchObject({ applied: 2, skipped: 0, cardEligible: true, cardCreated: true });
    expect(rows.size).toBe(2);
    expect(db.associateQuota.create).toHaveBeenCalledTimes(2);
    expect(db.associateQuota.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        provider: "AFILIACIONES",
        institutionalCode: "00212",
        accountingStatus: "EN_VOUCHER",
        voucherNumber: 4523,
      }),
    }));
    expect(syncCategory).toHaveBeenCalledTimes(1);
    expect(issue).toHaveBeenCalledTimes(1);

    const second = await service.apply(input);
    expect(second).toMatchObject({ applied: 0, skipped: 2 });
    expect(rows.size).toBe(2);
    expect(issue).toHaveBeenCalledTimes(2);
    expect(second.cardCreated).toBe(false);
  });

  it("no aplica cobertura cuando hay múltiples obligaciones compatibles (ambiguo)", async () => {
    const { service, rows } = harness(true, [{ sourceKey: "A", quotaNumber: 1 }, { sourceKey: "B", quotaNumber: 2 }]);
    const result = await service.apply(input);
    expect(result.applied).toBe(0);
    expect(result.ambiguous).toBe(2);
    expect(rows.size).toBe(0);
  });

  it("crea la inscripción local aunque no haya voucher SIE", async () => {
    const { service, rows, db } = harness(true);
    const result = await service.apply({ ...input, voucher: null, services: [input.services[0]] });

    expect(result.applied).toBe(1);
    expect(rows.size).toBe(1);
    expect(db.associateQuota.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        provider: "AFILIACIONES",
        concept: "INSCRIPCION",
        accountingStatus: "PENDIENTE",
        voucherNumber: null,
        isPresentInLastSuccessfulSync: false,
      }),
    }));
  });

  it("ensurePendingInscription crea solo la inscripcion pendiente sin cobertura ni carnet", async () => {
    const { service, rows, db, issue } = harness(true);
    await service.ensurePendingInscription({ ...input, voucher: null });

    expect(rows.size).toBe(0);
    expect(issue).not.toHaveBeenCalled();
    expect(db.associateQuota.create).toHaveBeenCalledTimes(1);
    expect(db.associateQuota.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        concept: "INSCRIPCION",
        provider: "AFILIACIONES",
        accountingStatus: "PENDIENTE",
        voucherNumber: null,
        isPresentInLastSuccessfulSync: false,
      }),
    }));
  });

  it("no emite carnet si no es elegible", async () => {
    const { service, issue } = harness(false);
    const result = await service.apply(input);
    expect(result.cardEligible).toBe(false);
    expect(issue).not.toHaveBeenCalled();
  });
});

describe("isQuotaCovered — identidad de obligación", () => {
  const base = { concept: "CUOTA", year: 2026, currency: "S/" };
  it("con sourceKey excluye solo la obligación exacta aunque compartan año", () => {
    const coverages = [{ sourceKey: "A", ...base, quotaNumber: null }];
    expect(isQuotaCovered({ sourceKey: "A", ...base, quotaNumber: 1 }, coverages, 2)).toBe(true);
    expect(isQuotaCovered({ sourceKey: "B", ...base, quotaNumber: 2 }, coverages, 2)).toBe(false);
  });
  it("sin referencia exacta solo excluye si la obligación es única en su grupo", () => {
    const coverages = [{ sourceKey: null, ...base, quotaNumber: null }];
    expect(isQuotaCovered({ sourceKey: "A", ...base, quotaNumber: 1 }, coverages, 1)).toBe(true);
    expect(isQuotaCovered({ sourceKey: "A", ...base, quotaNumber: 1 }, coverages, 2)).toBe(false);
  });
  it("con quotaNumber excluye únicamente esa cuota", () => {
    const coverages = [{ sourceKey: null, ...base, quotaNumber: 3 }];
    expect(isQuotaCovered({ sourceKey: "A", ...base, quotaNumber: 3 }, coverages, 2)).toBe(true);
    expect(isQuotaCovered({ sourceKey: "B", ...base, quotaNumber: 4 }, coverages, 2)).toBe(false);
  });
});
