import { assertQuotaFinancialV2Enabled } from "../Config/QuotaFinancialConfig";
import type { FinancialBackfillCandidate, FinancialBackfillIssue } from "../Models/QuotaFinancialBackfill";
import type { PrismaQuotaFinancialBackfillRepository } from "../Repositories/PrismaQuotaFinancialBackfillRepository";
import type { QuotaFinancialIngestionService } from "./QuotaFinancialIngestionService";
import type { QuotaSieClient } from "./QuotaSieClient";

export type FinancialReconciliationClass =
  | "MATCH"
  | "FINANCIAL_DATA_PENDING"
  | "MISSING_IN_SOURCE"
  | "MISSING_IN_TARGET"
  | "AMOUNT_MISMATCH"
  | "PAID_AMOUNT_MISMATCH"
  | "BALANCE_MISMATCH"
  | "PERIOD_MISMATCH"
  | "CURRENCY_MISMATCH"
  | "DOCUMENT_MISMATCH"
  | "FINANCIAL_STATUS_MISMATCH"
  | "IDENTITY_CONFLICT"
  | "INVALID_LEGACY_DATA";

export type FinancialReconciliationReport = {
  generatedAt: string;
  totalCodes: number;
  processedCodes: number;
  matchingCodes: number;
  codesWithDifferences: number;
  totals: Record<FinancialReconciliationClass, number>;
  issues: FinancialBackfillIssue[];
  skippedCodes: Array<{ code: string; reason: string }>;
  sample: Array<{
    code: string;
    quota: number | null;
    classes: FinancialReconciliationClass[];
    message: string;
  }>;
};

type Dependencies = {
  assertV2?: () => void;
  now?: () => Date;
};

type SieDependency = Pick<QuotaSieClient, "queryFinancialBySocCod">;
type IngestionDependency = Pick<QuotaFinancialIngestionService, "plan">;
type CandidateDependency = Pick<PrismaQuotaFinancialBackfillRepository, "listCandidates">;

function emptyTotals(): Record<FinancialReconciliationClass, number> {
  return {
    MATCH: 0,
    FINANCIAL_DATA_PENDING: 0,
    MISSING_IN_SOURCE: 0,
    MISSING_IN_TARGET: 0,
    AMOUNT_MISMATCH: 0,
    PAID_AMOUNT_MISMATCH: 0,
    BALANCE_MISMATCH: 0,
    PERIOD_MISMATCH: 0,
    CURRENCY_MISMATCH: 0,
    DOCUMENT_MISMATCH: 0,
    FINANCIAL_STATUS_MISMATCH: 0,
    IDENTITY_CONFLICT: 0,
    INVALID_LEGACY_DATA: 0,
  };
}

export class QuotaFinancialReconciliationService {
  private readonly assertV2: () => void;
  private readonly now: () => Date;

  public constructor(
    private readonly candidates: CandidateDependency,
    private readonly sie: SieDependency,
    private readonly ingestion: IngestionDependency,
    dependencies: Dependencies = {},
  ) {
    this.assertV2 = dependencies.assertV2 ?? assertQuotaFinancialV2Enabled;
    this.now = dependencies.now ?? (() => new Date());
  }

  public async report(input: { limit?: number; offset?: number; socCods?: readonly string[] } = {}): Promise<FinancialReconciliationReport> {
    this.assertV2();
    const limit = Math.min(50, Math.max(1, Math.floor(input.limit ?? 10)));
    const offset = Math.max(0, Math.floor(input.offset ?? 0));
    const { candidates, skipped } = await this.candidates.listCandidates({ limit, offset, socCods: input.socCods });
    const totals = emptyTotals();
    const issues: FinancialBackfillIssue[] = [];
    const sample: FinancialReconciliationReport["sample"] = [];
    let processedCodes = 0;
    let matchingCodes = 0;
    let codesWithDifferences = 0;

    for (const candidate of candidates) {
      const query = await this.sie.queryFinancialBySocCod(candidate.code);
      if (query.kind === "FAILED") {
        issues.push({ code: "SIE_QUERY_FAILED", socCod: candidate.code, socPagIte: null, message: query.error.code });
        codesWithDifferences += 1;
        continue;
      }
      if (query.kind === "NOT_FOUND") {
        issues.push({ code: "NOT_FOUND", socCod: candidate.code, socPagIte: null, message: query.message });
        codesWithDifferences += 1;
        continue;
      }
      try {
        const planned = await this.ingestion.plan(candidate, query.state, { allowHistoricalInsert: false });
        processedCodes += 1;
        const before = codesWithDifferences;
        for (const item of planned.plan.items) {
          const classes: FinancialReconciliationClass[] = [];
          if (item.action === "MATCH") {
            totals.MATCH += 1;
            continue;
          }
          if (item.action === "MISSING_IN_TARGET") {
            totals.MISSING_IN_TARGET += 1;
            classes.push("MISSING_IN_TARGET");
          }
          if (item.action === "IDENTITY_CONFLICT") {
            totals.IDENTITY_CONFLICT += 1;
            classes.push("IDENTITY_CONFLICT");
          }
          for (const difference of item.differences) {
            const mapped = mapDifference(difference);
            if (mapped) totals[mapped] += 1;
            classes.push(mapped ?? "INVALID_LEGACY_DATA");
          }
          if (classes.length > 0) {
            codesWithDifferences += 1;
            if (sample.length < 25) {
              sample.push({
                code: candidate.code,
                quota: item.quota.financial?.socPagIte ?? null,
                classes: [...new Set(classes)],
                message: item.reason ?? "Diferencia financiera",
              });
            }
          }
        }
        totals.MISSING_IN_SOURCE += planned.plan.missingInSource.length;
        if (planned.plan.missingInSource.length > 0) codesWithDifferences += 1;
        for (const issue of planned.plan.issues) {
          totals.INVALID_LEGACY_DATA += issue.code === "INVALID_LEGACY_DATA" ? 1 : 0;
          issues.push(issue);
        }
        if (before === codesWithDifferences) matchingCodes += 1;
      } catch (error) {
        issues.push({ code: "NORMALIZATION_FAILED", socCod: candidate.code, socPagIte: null, message: error instanceof Error ? error.message : "Error de normalización" });
        codesWithDifferences += 1;
      }
    }

    return {
      generatedAt: this.now().toISOString(),
      totalCodes: candidates.length,
      processedCodes,
      matchingCodes,
      codesWithDifferences,
      totals,
      issues,
      skippedCodes: skipped,
      sample,
    };
  }
}

function mapDifference(value: string): FinancialReconciliationClass | null {
  switch (value) {
    case "AMOUNT_MISMATCH": return "AMOUNT_MISMATCH";
    case "PAID_AMOUNT_MISMATCH": return "PAID_AMOUNT_MISMATCH";
    case "BALANCE_MISMATCH": return "BALANCE_MISMATCH";
    case "PERIOD_MISMATCH": return "PERIOD_MISMATCH";
    case "CURRENCY_MISMATCH": return "CURRENCY_MISMATCH";
    case "DOCUMENT_MISMATCH": return "DOCUMENT_MISMATCH";
    case "FINANCIAL_STATUS_MISMATCH": return "FINANCIAL_STATUS_MISMATCH";
    case "FINANCIAL_DATA_PENDING": return "FINANCIAL_DATA_PENDING";
    case "IDENTITY_CONFLICT": return "IDENTITY_CONFLICT";
    case "INVALID_LEGACY_DATA": return "INVALID_LEGACY_DATA";
    default: return null;
  }
}
