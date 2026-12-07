import type { DocumentType } from "@prisma/client";
import type { SieFinancialQuotaState } from "@/modules/afiliaciones/associates-integration/Models/AssociateIntegration";
import { QuotaDomainError } from "../Models/QuotaErrors";
import type { NormalizedQuota } from "../Models/QuotaModels";
import type { IFinancialQuotaRepository } from "../Repositories/Interfaces/IQuotaRepository";
import { QuotaNormalizer } from "./QuotaNormalizer";
import { planFinancialEnrichment, type FinancialPlan, type FinancialPlanIssue } from "./QuotaFinancialPlanner";

export type FinancialCandidateIdentity = {
  code: string;
  personId: number | null;
  documentType: DocumentType;
  documentNumber: string;
};

export type FinancialIngestionResult = {
  code: string;
  found: number;
  matched: number;
  enriched: number;
  inserted: number;
  ambiguous: number;
  missingInTarget: number;
  missingInSource: number;
  issues: FinancialPlanIssue[];
  plan: FinancialPlan | null;
  normalized: NormalizedQuota[];
};

export class QuotaFinancialIngestionService {
  private readonly normalizer = new QuotaNormalizer();

  public constructor(
    private readonly repository: IFinancialQuotaRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  public async plan(
    candidate: FinancialCandidateIdentity,
    state: SieFinancialQuotaState,
    options: { allowHistoricalInsert?: boolean } = {},
  ): Promise<{ normalized: NormalizedQuota[]; plan: FinancialPlan }> {
    if (state.status !== true) {
      return { normalized: [], plan: planFinancialEnrichment([], []) };
    }
    if (state.socCod.trim() !== candidate.code.trim()) {
      throw new QuotaDomainError("IDENTITY_CONFLICT", "La respuesta v2 pertenece a un SocCod distinto del solicitado.");
    }
    const normalized = this.normalizer.normalizeFinancial(state, {
      provider: "SIE",
      documentType: candidate.documentType,
      documentNumber: candidate.documentNumber,
      institutionalCode: candidate.code,
    }, { enrichedAt: this.now() });
    const existing = await this.repository.listFinancialByCode(candidate.code);
    const plan = planFinancialEnrichment(normalized, existing, { allowHistoricalInsert: options.allowHistoricalInsert });
    return { normalized, plan };
  }

  public async apply(
    candidate: FinancialCandidateIdentity,
    state: SieFinancialQuotaState,
    options: { allowHistoricalInsert?: boolean; actorUserId?: number | null } = {},
  ): Promise<FinancialIngestionResult> {
    let normalized: NormalizedQuota[] = [];
    let plan: FinancialPlan;
    try {
      const planned = await this.plan(candidate, state, options);
      normalized = planned.normalized;
      plan = planned.plan;
    } catch (error) {
      const code = error instanceof QuotaDomainError ? error.code : "FINANCIAL_NORMALIZATION_FAILED";
      return {
        code: candidate.code,
        found: 0,
        matched: 0,
        enriched: 0,
        inserted: 0,
        ambiguous: 0,
        missingInTarget: 0,
        missingInSource: 0,
        issues: [{ code, socCod: candidate.code, socPagIte: null, message: error instanceof Error ? error.message : "No se pudo normalizar la respuesta v2." }],
        plan: null,
        normalized: [],
      };
    }

    const updates = plan.items
      .filter((item) => item.action === "ENRICH" && item.existing)
      .map((item) => ({ existingId: item.existing!.id, quota: item.quota }));
    const inserts = plan.items
      .filter((item) => item.action === "INSERT" && item.insertSourceKey)
      .map((item) => ({ quota: item.quota, sourceKey: item.insertSourceKey! }));

    let enriched = 0;
    let inserted = 0;
    let unchangedByLock = 0;
    if (updates.length > 0 || inserts.length > 0) {
      const written = await this.repository.applyFinancialPlan({
        code: candidate.code,
        personId: candidate.personId,
        updates,
        inserts,
        syncedAt: this.now(),
        actorUserId: options.actorUserId ?? null,
      });
      enriched = written.enriched;
      inserted = written.inserted;
      unchangedByLock = written.unchanged;
    }

    return {
      code: candidate.code,
      found: normalized.length,
      matched: plan.counts.MATCH + unchangedByLock,
      enriched,
      inserted,
      ambiguous: plan.counts.IDENTITY_CONFLICT,
      missingInTarget: plan.counts.MISSING_IN_TARGET,
      missingInSource: plan.missingInSource.length,
      issues: plan.issues,
      plan,
      normalized,
    };
  }
}
