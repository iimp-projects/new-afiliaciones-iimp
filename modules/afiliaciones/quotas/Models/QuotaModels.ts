import type {
  DocumentType,
  QuotaAccountingStatus,
  QuotaConcept,
  QuotaFinancialState,
  QuotaSyncItemStatus,
  QuotaSyncRunStatus,
  QuotaSyncScope,
} from "@prisma/client";
import type { SieAssociateState, SieAssociateStateQuota } from "@/modules/afiliaciones/associates-integration/Models/AssociateIntegration";

export type QuotaPersonIdentity = {
  personId: number | null;
  documentType: DocumentType;
  documentNumber: string;
  institutionalCode: string | null;
};

export type QuotaIdentity = {
  personIdentityHash: string;
  documentType: DocumentType;
  documentNumberHash: string;
  sourceKey: string;
};

export type QuotaFinancialPayload = {
  orgCode: string;
  socCod: string;
  socPagIte: number;
  quotaType: string;
  originalAmount: string | null;
  originalCurrency: string | null;
  currencyNormalized: string | null;
  paidAmount: string | null;
  balanceAmount: string | null;
  financialStatus: QuotaFinancialState;
  documentTypeCode: string | null;
  documentDate: string | null;
  documentSerie: string | null;
  documentNumber: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  paidAt: string | null;
  legacyKey: string;
  fallbackSourceKey: string | null;
  contractVersion: "v2";
  serviceReferences: unknown;
  financialDataQuality: unknown;
  financialEnrichedAt: string;
  estadoFinancieroOriginal: string;
  indicadores: string[];
  clasificacionDatosDesconocidos: string | null;
  saldoConsistente: boolean | null;
  periodoValido: boolean | null;
  importesConocidos: boolean | null;
};

export type NormalizedQuota = {
  provider: string;
  personIdentityHash: string;
  documentType: DocumentType;
  documentNumberHash: string;
  sourceKey: string;
  sourcePayloadHash: string;
  institutionalCode: string | null;
  concept: QuotaConcept;
  quotaNumber: number | null;
  year: number;
  currency: string;
  amount: string;
  accountingStatus: QuotaAccountingStatus;
  membershipType: string;
  paidAt: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  receiptSerie: string | null;
  receiptNumber: string | null;
  financial?: QuotaFinancialPayload;
};

export type AssociateQuotaRecord = {
  id: number;
  personId: number | null;
  institutionalCode: string | null;
  provider: string;
  documentType: DocumentType;
  documentNumberHash: string;
  sourceKey: string;
  sourcePayloadHash: string;
  concept: QuotaConcept;
  quotaNumber: number | null;
  year: number;
  currency: string;
  amount: string;
  accountingStatus: QuotaAccountingStatus;
  membershipType: string;
  paidAt: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  receiptSerie: string | null;
  receiptNumber: string | null;
  orgCode?: string | null;
  socCod?: string | null;
  socPagIte?: number | null;
  quotaType?: string | null;
  originalAmount?: string | null;
  originalCurrency?: string | null;
  currencyNormalized?: string | null;
  paidAmount?: string | null;
  balanceAmount?: string | null;
  financialStatus?: QuotaFinancialState | null;
  documentTypeCode?: string | null;
  documentDate?: string | null;
  legacyKey?: string | null;
  contractVersion?: string | null;
  serviceReferences?: unknown;
  financialDataQuality?: unknown;
  financialEnrichedAt?: Date | null;
  isPresentInLastSuccessfulSync: boolean;
  firstSeenAt: Date;
  lastSeenAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

export type QuotaUpsertAction = "INSERTED" | "UPDATED" | "UNCHANGED";
export type QuotaUpsertResult = { action: QuotaUpsertAction; quota: AssociateQuotaRecord };
export type QuotaSyncWriteResult = {
  inserted: number;
  updated: number;
  unchanged: number;
  markedNotPresent: number;
};

export type QuotaSyncRunRecord = {
  id: number;
  status: QuotaSyncRunStatus;
  scope: QuotaSyncScope;
  requestedByUserId: number | null;
  startedAt: Date;
  finishedAt: Date | null;
  totalAssociates: number;
  processedAssociates: number;
  syncedAssociates: number;
  noDataAssociates: number;
  failedAssociates: number;
  quotasInserted: number;
  quotasUpdated: number;
  quotasUnchanged: number;
  checkpoint: unknown;
  summary: unknown;
  createdAt: Date;
  updatedAt: Date;
};

export type QuotaSyncItemRecord = {
  id: number;
  syncRunId: number;
  personId: number | null;
  institutionalCode: string | null;
  identityHash: string;
  status: QuotaSyncItemStatus;
  attempts: number;
  quotasRecovered: number;
  recordsCreated: number;
  recordsUpdated: number;
  errorCode: string | null;
  startedAt: Date;
  finishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type QuotaSyncRunCounters = {
  totalAssociates: number;
  processedAssociates: number;
  syncedAssociates: number;
  noDataAssociates: number;
  failedAssociates: number;
  quotasInserted: number;
  quotasUpdated: number;
  quotasUnchanged: number;
};

export type QuotaIngestionInput = {
  syncRunId: number;
  personId: number | null;
  documentType: string;
  documentNumber: string;
  institutionalCode?: string | null;
  expectedInstitutionalCode?: string | null;
  queriedBy?: "SOC_COD" | "DOCUMENT";
  state: SieAssociateState;
};

export type QuotaIngestionResult = {
  item: QuotaSyncItemRecord;
  status: QuotaSyncItemStatus;
  quotasRecovered: number;
  inserted: number;
  updated: number;
  unchanged: number;
  quotasAbsent: number;
  quotas: NormalizedQuota[];
};

export type SieQuotaContract = SieAssociateStateQuota;
