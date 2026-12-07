import type {
  QuotaTariffCategory,
  QuotaTariffImportStatus,
  QuotaTariffIssueSeverity,
  QuotaTariffSource,
  QuotaTariffStatus,
  QuotaTariffVariant,
} from "@prisma/client";
import type { Prisma } from "@prisma/client";
import type { TariffRecord } from "../../Models/QuotaTariff";

export type QuotaTransaction = Prisma.TransactionClient;

export type TariffCreateData = {
  year: number;
  membershipCategory: QuotaTariffCategory;
  variant: QuotaTariffVariant;
  amount: string;
  currency: string;
  status: QuotaTariffStatus;
  source: QuotaTariffSource;
  legacyTable?: string | null;
  legacyYear?: number | null;
  legacyColumn?: string | null;
  legacyCurrency?: string | null;
  legacyImportedAt?: Date | null;
  createdByUserId?: number | null;
  updatedByUserId?: number | null;
};

export type TariffUpdateData = {
  amount?: string;
  currency?: string;
  status?: QuotaTariffStatus;
  source?: QuotaTariffSource;
  legacyTable?: string | null;
  legacyYear?: number | null;
  legacyColumn?: string | null;
  legacyCurrency?: string | null;
  legacyImportedAt?: Date | null;
  updatedByUserId?: number | null;
};

export type TariffRevisionCreateData = {
  tariffId: number;
  previousAmount?: string | null;
  newAmount: string;
  previousCurrency?: string | null;
  newCurrency: string;
  previousStatus?: QuotaTariffStatus | null;
  newStatus: QuotaTariffStatus;
  reason?: string | null;
  source: QuotaTariffSource;
  changedByUserId?: number | null;
  correlationId?: string | null;
  payloadHash?: string | null;
};

export type TariffImportRunCreateData = {
  source: QuotaTariffSource;
  status: QuotaTariffImportStatus;
  correlationId?: string | null;
  requestedByUserId?: number | null;
  rowsRead?: number;
  rowsExpected?: number;
};

export type TariffImportRunUpdateData = {
  status?: QuotaTariffImportStatus;
  finishedAt?: Date | null;
  rowsRead?: number;
  rowsExpected?: number;
  rowsInserted?: number;
  rowsUpdated?: number;
  rowsUnchanged?: number;
  rowsSkipped?: number;
  rowsFailed?: number;
  summary?: Prisma.InputJsonValue | null;
};

export type TariffImportIssueCreateData = {
  code: string;
  severity: QuotaTariffIssueSeverity;
  legacyYear?: number | null;
  legacyColumn?: string | null;
  message: string;
  payload?: Prisma.InputJsonValue | null;
};

export type TariffAuditCreateData = {
  userId?: number | null;
  action: string;
  entity: string;
  entityId?: string | null;
  oldValues?: Prisma.InputJsonValue | null;
  newValues?: Prisma.InputJsonValue | null;
  traceId?: string | null;
  endpoint?: string | null;
  httpMethod?: string | null;
};

export interface IQuotaTariffRepository {
  transaction<T>(fn: (tx: QuotaTransaction) => Promise<T>): Promise<T>;
  lockYear(year: number, tx: QuotaTransaction): Promise<void>;
  listAll(tx?: QuotaTransaction): Promise<TariffRecord[]>;
  findById(id: number, tx?: QuotaTransaction): Promise<TariffRecord | null>;
  findByYear(year: number, tx?: QuotaTransaction): Promise<TariffRecord[]>;
  createTariff(data: TariffCreateData, tx?: QuotaTransaction): Promise<TariffRecord>;
  updateTariff(id: number, data: TariffUpdateData, tx?: QuotaTransaction): Promise<TariffRecord>;
  listRevisions(tariffId: number, tx?: QuotaTransaction): Promise<Array<TariffRevisionRecord>>;
  listRevisionsByYear(year: number, tx?: QuotaTransaction): Promise<Array<TariffRevisionRecord>>;
  createRevision(data: TariffRevisionCreateData, tx?: QuotaTransaction): Promise<void>;
  createImportRun(data: TariffImportRunCreateData): Promise<{ id: number }>;
  updateImportRun(id: number, data: TariffImportRunUpdateData, tx?: QuotaTransaction): Promise<void>;
  listImportRuns(page: number, pageSize: number): Promise<{ runs: TariffImportRunRecord[]; total: number }>;
  findImportRun(id: number): Promise<TariffImportRunRecord | null>;
  createIssues(runId: number, issues: readonly TariffImportIssueCreateData[], tx?: QuotaTransaction): Promise<void>;
  createAuditLog(data: TariffAuditCreateData, tx?: QuotaTransaction): Promise<void>;
  countQuotasByYearLocal(year: number, tx?: QuotaTransaction): Promise<number>;
}

export type TariffRevisionRecord = {
  id: number;
  tariffId: number;
  previousAmount: string | null;
  newAmount: string;
  previousCurrency: string | null;
  newCurrency: string;
  previousStatus: QuotaTariffStatus | null;
  newStatus: QuotaTariffStatus;
  reason: string | null;
  source: QuotaTariffSource;
  changedByUserId: number | null;
  changedByName: string | null;
  correlationId: string | null;
  createdAt: Date;
  year: number;
  membershipCategory: QuotaTariffCategory;
  variant: QuotaTariffVariant;
};

export type TariffImportRunRecord = {
  id: number;
  source: QuotaTariffSource;
  status: QuotaTariffImportStatus;
  startedAt: Date;
  finishedAt: Date | null;
  rowsRead: number;
  rowsExpected: number;
  rowsInserted: number;
  rowsUpdated: number;
  rowsUnchanged: number;
  rowsSkipped: number;
  rowsFailed: number;
  summary: unknown;
  correlationId: string | null;
  requestedByUserId: number | null;
};
