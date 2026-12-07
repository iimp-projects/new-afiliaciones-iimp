import type { DocumentType } from "@prisma/client";

export type FinancialBackfillCandidate = {
  code: string;
  personId: number | null;
  documentType: DocumentType;
  documentNumber: string;
};

export type FinancialBackfillIssue = {
  code: string;
  socCod: string | null;
  socPagIte: number | null;
  message: string;
};

export type FinancialBackfillPreview = {
  totalCodes: number;
  processedCodes: number;
  quotasFound: number;
  quotasMatched: number;
  quotasEnrichable: number;
  quotasInsertable: number;
  quotasAmbiguous: number;
  quotasMissingInTarget: number;
  quotasMissingInSource: number;
  issues: FinancialBackfillIssue[];
  skippedCodes: Array<{ code: string; reason: string }>;
  sample: Array<{
    code: string;
    found: number;
    matched: number;
    enriched: number;
    inserted: number;
    ambiguous: number;
    missingInTarget: number;
    missingInSource: number;
    indicators: string[];
  }>;
};

export type FinancialBackfillExecution = {
  runId: number;
  status: string;
  totalCodes: number;
  processedCodes: number;
  quotasFound: number;
  quotasMatched: number;
  quotasEnriched: number;
  quotasInserted: number;
  quotasAmbiguous: number;
  quotasMissingInTarget: number;
  quotasMissingInSource: number;
  issues: FinancialBackfillIssue[];
  skippedCodes: Array<{ code: string; reason: string }>;
};
