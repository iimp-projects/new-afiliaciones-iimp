import { describe, expect, it, vi } from "vitest";
import type { SieFinancialQuotaState } from "@/modules/afiliaciones/associates-integration/Models/AssociateIntegration";
import { QuotaFinancialBackfillService } from "../Services/QuotaFinancialBackfillService";
import type { FinancialPlan } from "../Services/QuotaFinancialPlanner";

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

function plan(counts: Partial<FinancialPlan["counts"]> = {}): FinancialPlan {
  return {
    items: [],
    counts: { MATCH: 0, ENRICH: 0, INSERT: 0, MISSING_IN_TARGET: 0, MISSING_IN_SOURCE: 0, IDENTITY_CONFLICT: 0, ...counts },
    missingInSource: [],
    issues: [],
  };
}

function dependencies() {
  const candidates = { listCandidates: vi.fn(async () => ({ candidates: [candidate], skipped: [] })) };
  const sie = { queryFinancialBySocCod: vi.fn(async () => ({ kind: "STATE" as const, state, attempts: 1, retries: 0 })) };
  const ingestion = {
    plan: vi.fn(async () => ({ normalized: [], plan: plan({ ENRICH: 1 }) })),
    apply: vi.fn(async () => ({ code: "00205", found: 1, matched: 0, enriched: 1, inserted: 0, ambiguous: 0, missingInTarget: 0, missingInSource: 0, issues: [], plan: plan({ ENRICH: 1 }), normalized: [] })),
  };
  const runs = {
    createRun: vi.fn(async () => ({ id: 7 })),
    updateRun: vi.fn(async () => undefined),
    findRun: vi.fn(async () => null),
  };
  return { candidates, sie, ingestion, runs };
}

describe("QuotaFinancialBackfillService", () => {
  it("previsualiza sin escribir", async () => {
    const deps = dependencies();
    const service = new QuotaFinancialBackfillService(deps.candidates, deps.sie, deps.ingestion, deps.runs, { assertV2: () => {}, assertBackfill: () => {}, now: () => new Date("2026-12-03T00:00:00Z") });
    const preview = await service.preview({ limit: 1, socCods: ["00205"] });
    expect(preview.quotasEnrichable).toBe(1);
    expect(preview.quotasFound).toBe(0);
    expect(deps.ingestion.apply).not.toHaveBeenCalled();
    expect(deps.runs.createRun).not.toHaveBeenCalled();
  });

  it("ejecuta y registra la corrida", async () => {
    const deps = dependencies();
    const service = new QuotaFinancialBackfillService(deps.candidates, deps.sie, deps.ingestion, deps.runs, { assertV2: () => {}, assertBackfill: () => {}, now: () => new Date("2026-12-03T00:00:00Z") });
    const result = await service.execute({ limit: 1, socCods: ["00205"], actorUserId: 1, correlationId: "test" });
    expect(result.runId).toBe(7);
    expect(result.status).toBe("SUCCEEDED");
    expect(result.quotasEnriched).toBe(1);
    expect(deps.runs.updateRun).toHaveBeenCalled();
  });

  it("respeta los flags deshabilitados", async () => {
    const deps = dependencies();
    const previewService = new QuotaFinancialBackfillService(deps.candidates, deps.sie, deps.ingestion, deps.runs, { assertV2: () => { throw new Error("DISABLED"); }, assertBackfill: () => {} });
    await expect(previewService.preview({ limit: 1 })).rejects.toThrow("DISABLED");

    const executeService = new QuotaFinancialBackfillService(deps.candidates, deps.sie, deps.ingestion, deps.runs, { assertV2: () => {}, assertBackfill: () => { throw new Error("BACKFILL_DISABLED"); } });
    await expect(executeService.execute({ limit: 1 })).rejects.toThrow("BACKFILL_DISABLED");
  });

  it("reanuda desde checkpoint", async () => {
    const deps = dependencies();
    deps.runs.findRun.mockResolvedValueOnce({ id: 9, totalCodes: 2, processedCodes: 1, quotasFound: 1, quotasMatched: 0, quotasEnriched: 1, quotasInserted: 0, quotasAmbiguous: 0, quotasMissingInTarget: 0, quotasMissingInSource: 0, checkpoint: { offset: 1 } } as never);
    const service = new QuotaFinancialBackfillService(deps.candidates, deps.sie, deps.ingestion, deps.runs, { assertV2: () => {}, assertBackfill: () => {}, now: () => new Date("2026-12-03T00:00:00Z") });
    const result = await service.execute({ limit: 1, resumeRunId: 9 });
    expect(result.runId).toBe(9);
    expect(deps.candidates.listCandidates).toHaveBeenCalledWith(expect.objectContaining({ offset: 1 }));
  });
});
