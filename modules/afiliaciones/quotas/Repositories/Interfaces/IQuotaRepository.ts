import type { Prisma } from "@prisma/client";
import type { AssociateQuotaRecord, NormalizedQuota, QuotaSyncWriteResult } from "../../Models/QuotaModels";

export type QuotaTransaction = Prisma.TransactionClient;

export type ApplySuccessfulSyncInput = {
  personId: number | null;
  institutionalCode: string | null;
  quotas: readonly NormalizedQuota[];
  syncedAt: Date;
  actorUserId?: number | null;
  tx?: QuotaTransaction;
};

export type ApplyFinancialPlanInput = {
  code: string;
  personId: number | null;
  updates: readonly { existingId: number; quota: NormalizedQuota }[];
  inserts: readonly { quota: NormalizedQuota; sourceKey: string }[];
  syncedAt: Date;
  actorUserId?: number | null;
};

export type QuotaFinancialWriteResult = {
  enriched: number;
  inserted: number;
  unchanged: number;
};

export interface IQuotaRepository {
  applySuccessfulSync(input: ApplySuccessfulSyncInput): Promise<QuotaSyncWriteResult>;
  findBySourceKey(sourceKey: string, tx?: QuotaTransaction): Promise<AssociateQuotaRecord | null>;
  listByPersonId(personId: number, tx?: QuotaTransaction): Promise<AssociateQuotaRecord[]>;
}

/** Ampliacion financiera v2. Se separa de IQuotaRepository para no romper fakes v1. */
export interface IFinancialQuotaRepository extends IQuotaRepository {
  applyFinancialPlan(input: ApplyFinancialPlanInput): Promise<QuotaFinancialWriteResult>;
  findByLegacyKey(legacyKey: string, tx?: QuotaTransaction): Promise<AssociateQuotaRecord | null>;
  listFinancialByCode(code: string, tx?: QuotaTransaction): Promise<AssociateQuotaRecord[]>;
}
