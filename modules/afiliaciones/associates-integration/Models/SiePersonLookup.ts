/**
 * Contrato de solo lectura para consultar una persona en el maestro
 * institucional de SIE 2.0 (A02.1). No persiste nada.
 *
 * EPeCod identifica a la persona; SocCod identifica una incorporación
 * institucional. No son equivalentes.
 */

export const SIE_PERSON_RESULTS = ["FOUND", "NOT_FOUND", "AMBIGUOUS"] as const;
export type SiePersonLookupOutcome = (typeof SIE_PERSON_RESULTS)[number];

export const SIE_PERSON_DOCUMENT_TYPES = ["DNI", "CE", "PASAPORTE"] as const;
export type SiePersonDocumentType = (typeof SIE_PERSON_DOCUMENT_TYPES)[number];

export const APP_PERSON_DOCUMENT_TYPES = ["DNI", "CE", "PASSPORT", "PASAPORTE"] as const;
export type AppPersonDocumentType = (typeof APP_PERSON_DOCUMENT_TYPES)[number];

export const SIE_PERSON_CLASSIFICATIONS = [
  "NUEVO",
  "REINGRESO",
  "ASOCIADO_EXISTENTE",
  "BLOQUEADO",
  "REVISION_MANUAL",
] as const;
export type SiePersonClassification = (typeof SIE_PERSON_CLASSIFICATIONS)[number];

export type SiePersonLookupRequest = {
  tipoDocumento: SiePersonDocumentType;
  numeroDocumento: string;
};

export type InstitutionalPersonLookupRequest = {
  tipoDocumento: AppPersonDocumentType;
  numeroDocumento: string;
};

export type SiePersonData = {
  codigo: string;
  tipoDocumento: SiePersonDocumentType;
  numeroDocumento: string;
  nombres: string | null;
  apellidoPaterno: string | null;
  apellidoMaterno: string | null;
  dadoDeBaja: boolean;
  fallecido: boolean;
};

export type SiePersonSituation = {
  tieneRegistro: boolean;
  codigoAsociado: string | null;
  estado: string | null;
  estadoDescripcion: string | null;
  fechaIncorporacion: string | null;
  finMembresia: string | null;
  cantidadRegistros: number;
  cantidadRegistrosHistoricos: number;
  clasificacionIngreso: SiePersonClassification;
  nuevoPermitido: boolean;
  reingresoPermitido: boolean;
  bloqueos: string[];
  motivo: string | null;
};

export type SiePersonLookupResponse = {
  estado: boolean;
  resultado: SiePersonLookupOutcome;
  persona: SiePersonData | null;
  situacionInstitucional: SiePersonSituation | null;
  coincidencias: number | null;
  motivo: string | null;
};

export type InstitutionalPersonLookupResult =
  | {
      outcome: "FOUND";
      correlationId: string;
      person: SiePersonData;
      situation: SiePersonSituation;
      message: string;
      reason: string | null;
    }
  | { outcome: "NOT_FOUND"; correlationId: string; message: string }
  | { outcome: "AMBIGUOUS"; correlationId: string; coincidencias: number; message: string };

export type SiePersonLookupErrorCode =
  | "FEATURE_DISABLED"
  | "CONFIGURATION_ERROR"
  | "INVALID_REQUEST"
  | "SIE_AUTHENTICATION"
  | "SIE_FORBIDDEN"
  | "SIE_BAD_REQUEST"
  | "SIE_ENDPOINT_NOT_FOUND"
  | "SIE_RATE_LIMITED"
  | "SIE_SERVER_ERROR"
  | "SIE_TIMEOUT"
  | "SIE_CONNECTION"
  | "SIE_INVALID_RESPONSE"
  | "SIE_UNAVAILABLE";

export type SiePersonLookupErrorOptions = {
  code: SiePersonLookupErrorCode;
  httpStatus?: number;
  retryable: boolean;
  retryAfterMs?: number;
  attempts?: number;
  retries?: number;
  correlationId?: string;
  cause?: unknown;
};

export class SiePersonLookupError extends Error {
  public readonly code: SiePersonLookupErrorCode;
  public readonly httpStatus?: number;
  public readonly retryable: boolean;
  public readonly retryAfterMs?: number;
  public readonly attempts?: number;
  public readonly retries?: number;
  public readonly correlationId?: string;

  public constructor(message: string, options: SiePersonLookupErrorOptions) {
    super(message, { cause: options.cause });
    this.name = "SiePersonLookupError";
    this.code = options.code;
    this.httpStatus = options.httpStatus;
    this.retryable = options.retryable;
    this.retryAfterMs = options.retryAfterMs;
    this.attempts = options.attempts;
    this.retries = options.retries;
    this.correlationId = options.correlationId;
  }
}
