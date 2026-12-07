import { describe, expect, it, vi } from "vitest";
import type { SieFinancialQuotaState } from "@/modules/afiliaciones/associates-integration/Models/AssociateIntegration";
import { QuotaFinancialReconciliationService } from "../Services/QuotaFinancialReconciliationService";
import type { FinancialPlan, FinancialPlanItem } from "../Services/QuotaFinancialPlanner";

const candidate = { code: "00205", personId: 1, documentType: "DNI" as const, documentNumber: "12345678" };
const state: SieFinancialQuotaState = {
  status: true,
  orgCod: "001",
  socCod: "00205",
  estadoAsociado: "V",
  codigoPersona: "P1",
  sistemaOrigen: "SIE",
  versionContrato: "v2",
  fechaConsulta: "2026-12-03T00:00:00Z",
  cuotas: [],
};

function item(action: FinancialPlanItem["action"], differences: FinancialPlanItem["differences"] = []): FinancialPlanItem {
  return { action, quota: { financial: { socPagIte: 1 } } as never, differences };
}

function plan(items: FinancialPlanItem[]): FinancialPlan {
  return {
    items,
    counts: { MATCH: 0, ENRICH: 0, INSERT: 0, MISSING_IN_TARGET: 0, MISSING_IN_SOURCE: 0, IDENTITY_CONFLICT: 0 },
    missingInSource: [],
    issues: [],
  };
}

function dependencies(planValue: FinancialPlan) {
  const candidates = { listCandidates: vi.fn(async () => ({ candidates: [candidate], skipped: [] })) };
  const sie = { queryFinancialBySocCod: vi.fn(async () => ({ kind: "STATE" as const, state, attempts: 1, retries: 0 })) };
  const ingestion = { plan: vi.fn(async () => ({ normalized: [], plan: planValue })) };
  return { candidates, sie, ingestion };
}

describe("QuotaFinancialReconciliationService", () => {
  it("clasifica coincidencias y datos pendientes", async () => {
    const deps = dependencies(plan([item("MATCH"), item("ENRICH", ["FINANCIAL_DATA_PENDING"])]));
    const service = new QuotaFinancialReconciliationService(deps.candidates, deps.sie, deps.ingestion, { assertV2: () => {}, now: () => new Date("2026-12-03T00:00:00Z") });
    const report = await service.report({ limit: 1, socCods: ["00205"] });
    expect(report.totals.MATCH).toBe(1);
    expect(report.totals.FINANCIAL_DATA_PENDING).toBe(1);
    expect(report.codesWithDifferences).toBe(1);
    expect(report.issues).toHaveLength(0);
  });

  it("clasifica faltantes sin escribirlos", async () => {
    const deps = dependencies(plan([item("MISSING_IN_TARGET")]));
    const service = new QuotaFinancialReconciliationService(deps.candidates, deps.sie, deps.ingestion, { assertV2: () => {}, now: () => new Date("2026-12-03T00:00:00Z") });
    const report = await service.report({ limit: 1, socCods: ["00205"] });
    expect(report.totals.MISSING_IN_TARGET).toBe(1);
    expect(report.codesWithDifferences).toBe(1);
  });

  it("respeta el flag v2", async () => {
    const deps = dependencies(plan([]));
    const service = new QuotaFinancialReconciliationService(deps.candidates, deps.sie, deps.ingestion, { assertV2: () => { throw new Error("DISABLED"); } });
    await expect(service.report({ limit: 1 })).rejects.toThrow("DISABLED");
  });
});
