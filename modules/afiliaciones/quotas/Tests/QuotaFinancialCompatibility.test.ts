import { describe, expect, it, vi } from "vitest";
import type { AssociateQuotaRecord, NormalizedQuota, QuotaFinancialPayload } from "../Models/QuotaModels";
import type { SieFinancialQuotaState } from "@/modules/afiliaciones/associates-integration/Models/AssociateIntegration";
import { planFinancialEnrichment } from "../Services/QuotaFinancialPlanner";
import { QuotaFinancialBackfillService } from "../Services/QuotaFinancialBackfillService";
import type { FinancialPlan } from "../Services/QuotaFinancialPlanner";
import type { QuotaFinancialSieQueryResult } from "../Services/QuotaSieClient";

function financial(overrides: Partial<QuotaFinancialPayload> = {}): QuotaFinancialPayload {
  return {
    orgCode: "001",
    socCod: "00205",
    socPagIte: 1,
    quotaType: "C",
    originalAmount: "50.0000",
    originalCurrency: "US$",
    currencyNormalized: "USD",
    paidAmount: "50.0000",
    balanceAmount: "0.0000",
    financialStatus: "PAGADA",
    documentTypeCode: null,
    documentDate: null,
    documentSerie: null,
    documentNumber: null,
    periodStart: "2024-01-01",
    periodEnd: "2024-12-31",
    paidAt: null,
    legacyKey: "SIE|001|00205|1",
    fallbackSourceKey: "SIE|hash|CUOTA|2024|1",
    contractVersion: "v2",
    serviceReferences: [],
    financialDataQuality: { indicators: [] },
    financialEnrichedAt: "2026-12-07T00:00:00Z",
    estadoFinancieroOriginal: "PAGADA",
    indicadores: [],
    clasificacionDatosDesconocidos: null,
    saldoConsistente: true,
    periodoValido: true,
    importesConocidos: true,
    ...overrides,
  };
}

function normalized(overrides: Partial<QuotaFinancialPayload> = {}): NormalizedQuota {
  const f = financial(overrides);
  return {
    provider: "SIE",
    personIdentityHash: "hash",
    documentType: "DNI",
    documentNumberHash: "doc",
    sourceKey: f.legacyKey,
    sourcePayloadHash: "payload",
    institutionalCode: f.socCod,
    concept: f.quotaType === "C" ? "CUOTA" : "INSCRIPCION",
    quotaNumber: f.quotaType === "C" ? 1 : null,
    year: 2024,
    currency: "US$",
    amount: "50.00",
    accountingStatus: "PENDIENTE",
    membershipType: "Vitalicio",
    paidAt: null,
    periodStart: f.periodStart,
    periodEnd: f.periodEnd,
    receiptSerie: null,
    receiptNumber: null,
    financial: f,
  };
}

function record(overrides: Partial<AssociateQuotaRecord> = {}): AssociateQuotaRecord {
  return {
    id: 1,
    personId: 1,
    institutionalCode: "00205",
    provider: "SIE",
    documentType: "DNI",
    documentNumberHash: "doc",
    sourceKey: "SIE|hash|CUOTA|2024|1",
    sourcePayloadHash: "v1",
    concept: "CUOTA",
    quotaNumber: 1,
    year: 2024,
    currency: "US$",
    amount: "50.00",
    accountingStatus: "PENDIENTE",
    membershipType: "Vitalicio",
    paidAt: null,
    periodStart: null,
    periodEnd: null,
    receiptSerie: null,
    receiptNumber: null,
    isPresentInLastSuccessfulSync: true,
    firstSeenAt: new Date(),
    lastSeenAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function v2Record(overrides: Partial<AssociateQuotaRecord> = {}): AssociateQuotaRecord {
  return record({
    legacyKey: "SIE|001|00205|1",
    contractVersion: "v2",
    orgCode: "001",
    socCod: "00205",
    socPagIte: 1,
    quotaType: "C",
    originalAmount: "50.0000",
    originalCurrency: "US$",
    currencyNormalized: "USD",
    paidAmount: "50.0000",
    balanceAmount: "0.0000",
    financialStatus: "PAGADA",
    periodStart: "2024-01-01",
    periodEnd: "2024-12-31",
    ...overrides,
  });
}

describe("Compatibilidad V1/V2 y protección de datos", () => {
  it("4. una cuota V1 previa se reconoce por fallbackSourceKey y no se duplica", () => {
    const plan = planFinancialEnrichment([normalized()], [record()]);
    expect(plan.counts.ENRICH).toBe(1);
    expect(plan.counts.INSERT).toBe(0);
    expect(plan.items[0].existing?.id).toBe(1);
  });

  it("5/16. una cuota V2 existente es idempotente (segunda ejecución = MATCH)", () => {
    const plan = planFinancialEnrichment([normalized()], [v2Record()]);
    expect(plan.counts.MATCH).toBe(1);
    expect(plan.counts.ENRICH).toBe(0);
    expect(plan.counts.INSERT).toBe(0);
  });

  it("6. la cuota histórica faltante solo se inserta con autorización, usando legacyKey", () => {
    const plan = planFinancialEnrichment([normalized()], [], { allowHistoricalInsert: true });
    expect(plan.counts.INSERT).toBe(1);
    expect(plan.items[0].insertSourceKey).toBe("SIE|001|00205|1");
  });

  it("7. una cuota sin código local se empareja por sourceKey y se enriquece", () => {
    const plan = planFinancialEnrichment([normalized()], [record({ institutionalCode: null })]);
    expect(plan.counts.ENRICH).toBe(1);
    expect(plan.counts.IDENTITY_CONFLICT).toBe(0);
  });

  it("9. una cuota nativa de Afiliaciones queda protegida", () => {
    const plan = planFinancialEnrichment([normalized()], [record({ provider: "AFILIACIONES" })]);
    expect(plan.counts.IDENTITY_CONFLICT).toBe(1);
    expect(plan.counts.ENRICH).toBe(0);
  });

  it("no enriquece una fila etiquetada con otro código institucional", () => {
    const plan = planFinancialEnrichment([normalized()], [record({ institutionalCode: "99999" })]);
    expect(plan.counts.IDENTITY_CONFLICT).toBe(1);
    expect(plan.counts.ENRICH).toBe(0);
  });

  it("10. no borra pagos/saldos locales cuando SIE devuelve NULL", () => {
    const plan = planFinancialEnrichment([normalized({ paidAmount: null, balanceAmount: null })], [v2Record()]);
    expect(plan.counts.MATCH).toBe(1);
    expect(plan.items[0].differences).not.toContain("PAID_AMOUNT_MISMATCH");
    expect(plan.items[0].differences).not.toContain("BALANCE_MISMATCH");
  });

  it("12. identidad ambigua por múltiples coincidencias naturales", () => {
    const plan = planFinancialEnrichment([normalized()], [record({ id: 1, sourceKey: "SIE|other|1" }), record({ id: 2, sourceKey: "SIE|other|2" })]);
    expect(plan.counts.IDENTITY_CONFLICT).toBe(1);
  });

  it("17. detecta diferencias de importe y moneda", () => {
    const plan = planFinancialEnrichment([normalized({ originalAmount: "60.0000", originalCurrency: "S/", currencyNormalized: "PEN" })], [v2Record()]);
    expect(plan.counts.ENRICH).toBe(1);
    expect(plan.items[0].differences).toContain("AMOUNT_MISMATCH");
    expect(plan.items[0].differences).toContain("CURRENCY_MISMATCH");
  });

  it("18. dos inscripciones de códigos distintos no colisionan gracias a legacyKey", () => {
    const a = normalized({ socCod: "00205", socPagIte: 1, quotaType: "I", legacyKey: "SIE|001|00205|1", fallbackSourceKey: "SIE|hash|INSCRIPCION|INSCRIPCION" });
    const b = normalized({ socCod: "04116", socPagIte: 1, quotaType: "I", legacyKey: "SIE|001|04116|1", fallbackSourceKey: "SIE|hash|INSCRIPCION|INSCRIPCION" });
    const plan = planFinancialEnrichment([a, b], [], { allowHistoricalInsert: true });
    expect(plan.counts.INSERT).toBe(2);
    expect(plan.items.map((item) => item.insertSourceKey)).toEqual(["SIE|001|00205|1", "SIE|001|04116|1"]);
  });
});

function plan(counts: Partial<FinancialPlan["counts"]> = {}): FinancialPlan {
  return {
    items: [],
    counts: { MATCH: 0, ENRICH: 0, INSERT: 0, MISSING_IN_TARGET: 0, MISSING_IN_SOURCE: 0, IDENTITY_CONFLICT: 0, ...counts },
    missingInSource: [],
    issues: [],
  };
}

const candidate = { code: "77777", personId: 9, documentType: "DNI" as const, documentNumber: "12345678" };
const state: SieFinancialQuotaState = {
  status: true,
  orgCod: "001",
  socCod: "77777",
  estadoAsociado: "A",
  codigoPersona: "P9",
  sistemaOrigen: "SIE",
  versionContrato: "v2",
  fechaConsulta: "2026-12-07T00:00:00Z",
  cuotas: [],
};

function backfillDeps() {
  const candidates = { listCandidates: vi.fn(async () => ({ candidates: [candidate], skipped: [] })) };
  const sie = { queryFinancialBySocCod: vi.fn<(socCod: string) => Promise<QuotaFinancialSieQueryResult>>(async () => ({ kind: "FAILED", error: { code: "SIE_TIMEOUT", attempts: 3 }, attempts: 3, retries: 2 })) };
  const ingestion = {
    plan: vi.fn(async () => ({ normalized: [], plan: plan() })),
    apply: vi.fn(async () => ({ code: candidate.code, found: 0, matched: 0, enriched: 0, inserted: 0, ambiguous: 0, missingInTarget: 0, missingInSource: 0, issues: [], plan: plan(), normalized: [] })),
  };
  const runs = { createRun: vi.fn(async () => ({ id: 5 })), updateRun: vi.fn(async () => undefined), findRun: vi.fn(async () => null) };
  return { candidates, sie, ingestion, runs };
}

describe("Backfill: aislado y seguro ante fallos", () => {
  it("3/14. un código sin cuotas locales entra al backfill y un error/timeout no escribe", async () => {
    const deps = backfillDeps();
    const service = new QuotaFinancialBackfillService(deps.candidates, deps.sie, deps.ingestion, deps.runs, { assertV2: () => {}, assertBackfill: () => {}, now: () => new Date("2026-12-07T00:00:00Z") });
    const preview = await service.preview({ limit: 1, codes: [candidate.code] });
    expect(preview.issues.some((issue) => issue.code === "SIE_QUERY_FAILED")).toBe(true);
    expect(deps.ingestion.plan).not.toHaveBeenCalled();
    expect(deps.runs.createRun).not.toHaveBeenCalled();
    expect(deps.candidates.listCandidates).toHaveBeenCalledWith(expect.objectContaining({ codes: [candidate.code] }));
  });

  it("14b. execute con error de SIE no inserta y reporta FAILED", async () => {
    const deps = backfillDeps();
    const service = new QuotaFinancialBackfillService(deps.candidates, deps.sie, deps.ingestion, deps.runs, { assertV2: () => {}, assertBackfill: () => {}, now: () => new Date("2026-12-07T00:00:00Z") });
    const result = await service.execute({ limit: 1, codes: [candidate.code] });
    expect(result.status).toBe("FAILED");
    expect(result.quotasInserted).toBe(0);
    expect(deps.ingestion.apply).not.toHaveBeenCalled();
  });

  it("13. historial vacío no genera inserciones ni errores", async () => {
    const deps = backfillDeps();
    deps.sie.queryFinancialBySocCod.mockResolvedValueOnce({ kind: "STATE" as const, state, attempts: 1, retries: 0 });
    deps.ingestion.plan.mockResolvedValueOnce({ normalized: [], plan: plan() });
    const service = new QuotaFinancialBackfillService(deps.candidates, deps.sie, deps.ingestion, deps.runs, { assertV2: () => {}, assertBackfill: () => {}, now: () => new Date("2026-12-07T00:00:00Z") });
    const preview = await service.preview({ limit: 1, codes: [candidate.code] });
    expect(preview.quotasInsertable).toBe(0);
    expect(preview.issues).toHaveLength(0);
    expect(deps.ingestion.apply).not.toHaveBeenCalled();
  });
});
