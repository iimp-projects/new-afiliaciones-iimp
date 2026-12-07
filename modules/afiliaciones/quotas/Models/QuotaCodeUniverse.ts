import type { DocumentType } from "@prisma/client";
import type { SieAssociateListPage } from "@/modules/afiliaciones/associates-integration/Models/SieAssociateList";

/**
 * Estado de un código institucional dentro del padrón SIE.
 *
 * - LINKED: existe registro de vinculación con persona y documento válido.
 * - UNLINKED: existe el código pero no está vinculado a una persona.
 * - MISSING_RECORD: la API devuelve el código pero no hay registro local.
 * - SPECIAL_CODE: código no numérico o fuera del rango esperado (no se convierte a número).
 * - AMBIGUOUS_IDENTITY: el registro local está marcado como conflicto.
 * - INVALID_DOCUMENT: vinculado pero sin tipo/número de documento soportado.
 */
export type QuotaCodeStatus =
  | "LINKED"
  | "UNLINKED"
  | "MISSING_RECORD"
  | "SPECIAL_CODE"
  | "AMBIGUOUS_IDENTITY"
  | "INVALID_DOCUMENT";

export type QuotaCodeCandidate = {
  /** Código institucional como cadena, preservando ceros a la izquierda. */
  code: string;
  personId: number | null;
  documentType: DocumentType | null;
  documentNumber: string | null;
  /** Estado SIE del asociado (A/E/X/R/F/U/V/H/T) cuando se conoce. */
  sourceType: string | null;
  status: QuotaCodeStatus;
  reasons: string[];
};

export type QuotaCodeUniverseReport = {
  source: "API" | "RECORDS";
  totalCodes: number;
  linked: number;
  unlinked: number;
  missingRecord: number;
  specialCode: number;
  ambiguous: number;
  invalidDocument: number;
  pages: number;
  totalRegistros: number;
  duplicates: number;
};

export type QuotaCodeSelection = {
  candidates: QuotaCodeCandidate[];
  report: QuotaCodeUniverseReport;
};

/** Dependencia estructural mínima sobre el cliente de la API de asociados. */
export type QuotaAssociateListSource = {
  listAssociates(input: { pagina?: number; tamanioPagina?: number; tipo?: string }): Promise<SieAssociateListPage>;
};
