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

export type QuotaTariffSnapshot = {
  id: number | null;
  year: number;
  membershipCategory: string;
  variant: string;
  amount: string;
  currency: string;
  source: string;
  status: string;
  /** true cuando la tarifa vigente se reutiliza para un ejercicio futuro sin tarifa propia. */
  fallback?: boolean;
};

export type QuotaAnnualitiesPreviewLine = {
  year: number;
  status: "EXISTS" | "CREATE" | "TARIFF_NOT_FOUND";
  quotaId: number | null;
  sourceKey: string | null;
  provider: string | null;
  concept: "CUOTA";
  quotaNumber: number | null;
  amount: string | null;
  currency: string | null;
  periodStart: string;
  periodEnd: string;
  tariff: QuotaTariffSnapshot | null;
  message: string;
};

export type QuotaAnnualitiesPreview = {
  identity: QuotaCreationIdentity;
  source: "POSTGRES";
  lines: QuotaAnnualitiesPreviewLine[];
  totalAmount: string;
  currency: string | null;
  canCreateAll: boolean;
};

export type QuotaAnnualitiesCreateResult = {
  identity: QuotaCreationIdentity;
  source: "POSTGRES";
  batchIdempotencyKey: string;
  lines: Array<QuotaAnnualitiesPreviewLine & {
    result: "CREATED" | "EXISTING" | "REPLAYED";
    quotaId: number | null;
    idempotent: boolean;
  }>;
  created: number;
  existing: number;
  totalAmount: string;
  currency: string | null;
  message: string;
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
  | "TARIFF_NOT_FOUND"
  | "AMOUNT_MISMATCH"
  | "CURRENCY_MISMATCH"
  | "SIE_NOT_ALLOWED"
  | "SIE_UNAVAILABLE"
  | "SIE_OPERATION_UNCERTAIN";

export type QuotaCreationResult = QuotaCreationPreview & {
  idempotent: boolean;
  syncStatus: "SYNCED" | "PENDING" | "FAILED";
  syncMessage: string | null;
  message: string;
};
