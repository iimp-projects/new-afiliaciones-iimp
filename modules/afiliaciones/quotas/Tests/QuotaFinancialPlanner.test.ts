import { describe, expect, it } from "vitest";
import type { AssociateQuotaRecord, NormalizedQuota, QuotaFinancialPayload } from "../Models/QuotaModels";
import { planFinancialEnrichment } from "../Services/QuotaFinancialPlanner";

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
    financialEnrichedAt: "2026-12-03T00:00:00Z",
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
    concept: "CUOTA",
    quotaNumber: 1,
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
    documentTypeCode: null,
    documentDate: null,
    financialDataQuality: { indicators: [] },
    ...overrides,
  });
}

describe("planFinancialEnrichment", () => {
  it("marca coincidencia cuando la cuota v2 ya esta enriquecida", () => {
    const plan = planFinancialEnrichment([normalized()], [v2Record()]);
    expect(plan.counts.MATCH).toBe(1);
    expect(plan.counts.ENRICH).toBe(0);
  });

  it("enriquece una cuota v1 sin borrar su identidad", () => {
    const plan = planFinancialEnrichment([normalized()], [record()]);
    expect(plan.counts.ENRICH).toBe(1);
    expect(plan.items[0].existing?.id).toBe(1);
    expect(plan.items[0].differences).toContain("FINANCIAL_DATA_PENDING");
  });

  it("usa el sourceKey v1 como fallback", () => {
    const plan = planFinancialEnrichment([normalized()], [record({ sourceKey: "SIE|hash|CUOTA|2024|1" })]);
    expect(plan.counts.ENRICH).toBe(1);
  });

  it("no inserta faltantes sin autorizacion", () => {
    const plan = planFinancialEnrichment([normalized()], []);
    expect(plan.counts.MISSING_IN_TARGET).toBe(1);
    expect(plan.counts.INSERT).toBe(0);
    expect(plan.issues.some((issue) => issue.code === "MISSING_IN_TARGET")).toBe(true);
  });

  it("inserta faltantes historicos solo con autorizacion", () => {
    const plan = planFinancialEnrichment([normalized()], [], { allowHistoricalInsert: true });
    expect(plan.counts.INSERT).toBe(1);
    expect(plan.items[0].insertSourceKey).toBe("SIE|001|00205|1");
  });

  it("detecta conflicto por identidad natural multiple", () => {
    const plan = planFinancialEnrichment([normalized()], [record({ id: 1, legacyKey: null, sourceKey: "SIE|other|1" }), record({ id: 2, legacyKey: null, sourceKey: "SIE|other|2" })]);
    expect(plan.counts.IDENTITY_CONFLICT).toBe(1);
    expect(plan.issues.some((issue) => issue.code === "IDENTITY_CONFLICT")).toBe(true);
  });

  it("no sobrescribe una cuota asociada a otra clave legacy", () => {
    const plan = planFinancialEnrichment([normalized()], [record({ legacyKey: "SIE|001|99999|1" })]);
    expect(plan.counts.IDENTITY_CONFLICT).toBe(1);
  });

  it("reporta cuotas locales ausentes en v2 sin borrarlas", () => {
    const plan = planFinancialEnrichment([normalized()], [record({ id: 2, year: 2023, quotaNumber: 2, legacyKey: "SIE|001|00205|2", socCod: "00205", socPagIte: 2 })]);
    expect(plan.missingInSource).toHaveLength(1);
    expect(plan.counts.MISSING_IN_SOURCE).toBe(1);
  });

  it("mantiene separadas obligaciones de distintos SocCod", () => {
    const a = normalized({ socCod: "00205", legacyKey: "SIE|001|00205|1" });
    const b = normalized({ socCod: "00342", legacyKey: "SIE|001|00342|1", fallbackSourceKey: "SIE|hash|CUOTA|2024|2" });
    const plan = planFinancialEnrichment([a, b], [record({ legacyKey: "SIE|001|00205|1" }), record({ id: 2, institutionalCode: "00342", sourceKey: "SIE|hash|CUOTA|2024|2" })]);
    expect(plan.counts.ENRICH).toBe(2);
  });
});
