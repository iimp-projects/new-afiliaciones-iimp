export type SieQuotaPreview = {
  inicio: string | null;
  fin: string | null;
  anio: number | null;
  importe: string | null;
  moneda: string | null;
  tipo: string | null;
  puede: boolean;
  motivo: string | null;
  ultimaFin: string | null;
  anticipada: boolean;
  lineas: number | null;
  socioCodigo: string | null;
  idempotencyKey: string | null;
  idempotente: boolean;
};

export type QuotaCreationIdentity = {
  personId: number;
  fullName: string;
  documentType: string;
  documentNumber: string;
  institutionalCode: string;
  categoryCode: string | null;
  membershipType: string | null;
};

export type QuotaCreationPreview = {
  identity: QuotaCreationIdentity;
  preview: SieQuotaPreview;
  /** Fuente efectiva de creacion: SIE (contrato institucional) o POSTGRES (local). */
  source?: "SIE" | "POSTGRES";
};

export type QuotaCreationRequest = {
  idempotencyKey: string;
};

export type QuotaCreationErrorCode =
  | "FEATURE_DISABLED"
  | "INVALID_INPUT"
  | "PERSON_NOT_FOUND"
  | "MISSING_INSTITUTIONAL_CODE"
  | "AMBIGUOUS_INSTITUTIONAL_CODE"
  | "DUPLICATE_QUOTA"
  | "SIE_NOT_ALLOWED"
  | "SIE_UNAVAILABLE"
  | "SIE_OPERATION_UNCERTAIN";

export type QuotaCreationResult = QuotaCreationPreview & {
  idempotent: boolean;
  syncStatus: "SYNCED" | "PENDING" | "FAILED";
  syncMessage: string | null;
  message: string;
};
