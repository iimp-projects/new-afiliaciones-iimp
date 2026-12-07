import type { Prisma } from "@prisma/client";
import { assertQuotaFinancialBackfillEnabled, assertQuotaFinancialV2Enabled } from "../Config/QuotaFinancialConfig";
import type {
  FinancialBackfillCandidate,
  FinancialBackfillExecution,
  FinancialBackfillIssue,
  FinancialBackfillPreview,
} from "../Models/QuotaFinancialBackfill";
import type { PrismaQuotaFinancialBackfillRepository } from "../Repositories/PrismaQuotaFinancialBackfillRepository";
import type { QuotaFinancialIngestionService } from "./QuotaFinancialIngestionService";
import type { QuotaSieClient } from "./QuotaSieClient";

export type FinancialBackfillRequest = {
  limit?: number;
  offset?: number;
  socCods?: readonly string[];
  /** Universo de códigos a procesar (padrón institucional). Si se omite, se usa el padrón completo. */
  codes?: readonly string[];
  allowHistoricalInsert?: boolean;
  actorUserId?: number | null;
  correlationId?: string;
  resumeRunId?: number;
};

type Dependencies = {
  assertV2?: () => void;
  assertBackfill?: () => void;
  now?: () => Date;
};

type SieDependency = Pick<QuotaSieClient, "queryFinancialBySocCod">;
type IngestionDependency = Pick<QuotaFinancialIngestionService, "plan" | "apply">;
type CandidateDependency = Pick<PrismaQuotaFinancialBackfillRepository, "listCandidates">;
type RunDependency = Pick<PrismaQuotaFinancialBackfillRepository, "createRun" | "updateRun" | "findRun">;

export class QuotaFinancialBackfillService {
  private readonly assertV2: () => void;
  private readonly assertBackfill: () => void;
  private readonly now: () => Date;

  public constructor(
    private readonly candidates: CandidateDependency,
    private readonly sie: SieDependency,
    private readonly ingestion: IngestionDependency,
    private readonly runs: RunDependency,
    dependencies: Dependencies = {},
  ) {
    this.assertV2 = dependencies.assertV2 ?? assertQuotaFinancialV2Enabled;
    this.assertBackfill = dependencies.assertBackfill ?? assertQuotaFinancialBackfillEnabled;
    this.now = dependencies.now ?? (() => new Date());
  }

  public async preview(request: FinancialBackfillRequest = {}): Promise<FinancialBackfillPreview> {
    this.assertV2();
    const limit = clamp(request.limit ?? 10, 1, 50);
    const offset = Math.max(0, request.offset ?? 0);
    const { candidates, skipped } = await this.candidates.listCandidates({ limit, offset, socCods: request.socCods, codes: request.codes });
    const preview: FinancialBackfillPreview = {
      totalCodes: candidates.length,
      processedCodes: 0,
      quotasFound: 0,
      quotasMatched: 0,
      quotasEnrichable: 0,
      quotasInsertable: 0,
      quotasAmbiguous: 0,
      quotasMissingInTarget: 0,
      quotasMissingInSource: 0,
      issues: [],
      skippedCodes: skipped,
      sample: [],
    };

    for (const candidate of candidates) {
      const query = await this.sie.queryFinancialBySocCod(candidate.code);
      if (query.kind === "FAILED") {
        preview.issues.push(issue("SIE_QUERY_FAILED", candidate.code, null, query.error.code));
        continue;
      }
      if (query.kind === "NOT_FOUND") {
        preview.issues.push(issue("NOT_FOUND", candidate.code, null, query.message));
        continue;
      }
      try {
        const planned = await this.ingestion.plan(candidate, query.state, { allowHistoricalInsert: request.allowHistoricalInsert });
        preview.processedCodes += 1;
        preview.quotasFound += planned.normalized.length;
        preview.quotasMatched += planned.plan.counts.MATCH;
        preview.quotasEnrichable += planned.plan.counts.ENRICH;
        preview.quotasInsertable += planned.plan.counts.INSERT;
        preview.quotasAmbiguous += planned.plan.counts.IDENTITY_CONFLICT;
        preview.quotasMissingInTarget += planned.plan.counts.MISSING_IN_TARGET;
        preview.quotasMissingInSource += planned.plan.missingInSource.length;
        preview.issues.push(...planned.plan.issues);
        if (preview.sample.length < 10) {
          preview.sample.push({
            code: candidate.code,
            found: planned.normalized.length,
            matched: planned.plan.counts.MATCH,
            enriched: planned.plan.counts.ENRICH,
            inserted: planned.plan.counts.INSERT,
            ambiguous: planned.plan.counts.IDENTITY_CONFLICT,
            missingInTarget: planned.plan.counts.MISSING_IN_TARGET,
            missingInSource: planned.plan.missingInSource.length,
            indicators: [...new Set(planned.normalized.flatMap((quota) => quota.financial?.indicadores ?? []))],
          });
        }
      } catch (error) {
        preview.issues.push(issue("NORMALIZATION_FAILED", candidate.code, null, error instanceof Error ? error.message : "Error de normalización"));
      }
    }
    return preview;
  }

  public async execute(request: FinancialBackfillRequest = {}): Promise<FinancialBackfillExecution> {
    this.assertV2();
    this.assertBackfill();
    const limit = clamp(request.limit ?? 10, 1, 50);
    const existingRun = request.resumeRunId ? await this.runs.findRun(request.resumeRunId) : null;
    if (request.resumeRunId && !existingRun) throw new Error("La corrida de backfill no existe.");
    const checkpoint = existingRun?.checkpoint && typeof existingRun.checkpoint === "object" ? existingRun.checkpoint as Record<string, unknown> : {};
    const offset = existingRun ? Math.max(0, Number(checkpoint.offset ?? 0)) : Math.max(0, request.offset ?? 0);
    const { candidates, skipped } = await this.candidates.listCandidates({ limit, offset, socCods: request.socCods, codes: request.codes });

    const run = existingRun ?? await this.runs.createRun({
      mode: "EXECUTE",
      totalCodes: candidates.length,
      requestedByUserId: request.actorUserId ?? null,
      correlationId: request.correlationId ?? null,
      checkpoint: { offset, lastCode: null } as Prisma.InputJsonValue,
    });

    const execution: FinancialBackfillExecution = {
      runId: run.id,
      status: "RUNNING",
      totalCodes: existingRun?.totalCodes ?? candidates.length,
      processedCodes: existingRun?.processedCodes ?? 0,
      quotasFound: existingRun?.quotasFound ?? 0,
      quotasMatched: existingRun?.quotasMatched ?? 0,
      quotasEnriched: existingRun?.quotasEnriched ?? 0,
      quotasInserted: existingRun?.quotasInserted ?? 0,
      quotasAmbiguous: existingRun?.quotasAmbiguous ?? 0,
      quotasMissingInTarget: existingRun?.quotasMissingInTarget ?? 0,
      quotasMissingInSource: existingRun?.quotasMissingInSource ?? 0,
      issues: skipped.map((item) => issue("SKIPPED_CODE", item.code, null, item.reason)),
      skippedCodes: skipped,
    };
    const issues: FinancialBackfillIssue[] = [...execution.issues];

    for (let index = 0; index < candidates.length; index += 1) {
      const candidate = candidates[index];
      const query = await this.sie.queryFinancialBySocCod(candidate.code);
      if (query.kind === "FAILED") {
        issues.push(issue("SIE_QUERY_FAILED", candidate.code, null, query.error.code));
      } else if (query.kind === "NOT_FOUND") {
        issues.push(issue("NOT_FOUND", candidate.code, null, query.message));
      } else {
        try {
          const result = await this.ingestion.apply(candidate, query.state, {
            allowHistoricalInsert: request.allowHistoricalInsert,
            actorUserId: request.actorUserId ?? null,
          });
          execution.processedCodes += 1;
          execution.quotasFound += result.found;
          execution.quotasMatched += result.matched;
          execution.quotasEnriched += result.enriched;
          execution.quotasInserted += result.inserted;
          execution.quotasAmbiguous += result.ambiguous;
          execution.quotasMissingInTarget += result.missingInTarget;
          execution.quotasMissingInSource += result.missingInSource;
          issues.push(...result.issues);
        } catch (error) {
          issues.push(issue("FINANCIAL_APPLY_FAILED", candidate.code, null, error instanceof Error ? error.message : "Error al enriquecer"));
        }
      }
      const checkpoint = { offset: offset + index + 1, lastCode: candidate.code };
      await this.runs.updateRun(run.id, {
        processedCodes: execution.processedCodes,
        quotasFound: execution.quotasFound,
        quotasMatched: execution.quotasMatched,
        quotasEnriched: execution.quotasEnriched,
        quotasInserted: execution.quotasInserted,
        quotasAmbiguous: execution.quotasAmbiguous,
        quotasMissingInTarget: execution.quotasMissingInTarget,
        quotasMissingInSource: execution.quotasMissingInSource,
        checkpoint: checkpoint as Prisma.InputJsonValue,
        issues: issues as unknown as Prisma.InputJsonValue,
      });
    }

    execution.issues = issues;
    execution.status = issues.length > 0 ? (execution.processedCodes > 0 ? "PARTIAL" : "FAILED") : "SUCCEEDED";
    await this.runs.updateRun(run.id, {
      status: execution.status,
      processedCodes: execution.processedCodes,
      quotasFound: execution.quotasFound,
      quotasMatched: execution.quotasMatched,
      quotasEnriched: execution.quotasEnriched,
      quotasInserted: execution.quotasInserted,
      quotasAmbiguous: execution.quotasAmbiguous,
      quotasMissingInTarget: execution.quotasMissingInTarget,
      quotasMissingInSource: execution.quotasMissingInSource,
      issues: issues as unknown as Prisma.InputJsonValue,
      summary: {
        contractVersion: "v2",
        totalCodes: execution.totalCodes,
        processedCodes: execution.processedCodes,
        allowHistoricalInsert: request.allowHistoricalInsert === true,
      } as Prisma.InputJsonValue,
      finishedAt: this.now(),
    });
    return execution;
  }
}

function issue(code: string, socCod: string | null, socPagIte: number | null, message: string): FinancialBackfillIssue {
  return { code, socCod, socPagIte, message };
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.floor(value)));
}
