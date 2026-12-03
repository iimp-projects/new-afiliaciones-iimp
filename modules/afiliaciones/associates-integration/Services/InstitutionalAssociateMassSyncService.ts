import {
  SPECIAL_INSTITUTIONAL_CODES,
  isValidInstitutionalCode,
  normalizeInstitutionalCode,
} from "@/modules/shared/Utils/institutionalCode";

export const SIE_TO_APP_DOCUMENT_TYPE: Record<string, "DNI" | "CE" | "PASSPORT"> = {
  "1": "DNI",
  "4": "CE",
  "7": "PASSPORT",
};

export const DEFAULT_MAX_CODES_PER_PERSON_FOR_AUTO = 10;

export type InstitutionalMassSyncApiRecord = {
  documentType: string;
  documentNumber: string;
  externalCode: string;
  sourceType: string;
  sourceDescription: string | null;
};

export type InstitutionalMassSyncPerson = {
  id: number;
  documentType: string;
  documentNumber: string;
  associateCode: string | null;
};

export type InstitutionalMassSyncExistingRecord = {
  id: number;
  externalCode: string;
  personId: number | null;
  linkStatus: string;
  sourceType: string;
  sourceDescription: string | null;
  categoryId: number | null;
};

export type InstitutionalMassSyncDecisionKind =
  | "MATCHED"
  | "STATUS_DIFFERENCE"
  | "LINK_MISSING_RECORD"
  | "LINK_UNLINKED_RECORD"
  | "MISSING_CODE"
  | "MISSING_ASSOCIATE_RECORD"
  | "INTERNAL_CODE_PRESENT"
  | "PERSON_NOT_FOUND"
  | "AMBIGUOUS_DOCUMENT"
  | "UNSUPPORTED_DOCUMENT"
  | "IDENTITY_CONFLICT"
  | "MULTIPLE_CODES"
  | "SPECIAL_CODE"
  | "DUPLICATE_CODE"
  | "API_NOT_FOUND";

export type InstitutionalMassSyncDecision = {
  kind: InstitutionalMassSyncDecisionKind;
  code: string;
  personId: number | null;
  existingRecordId: number | null;
  sourceType: string;
  sourceDescription: string | null;
  safeToApply: boolean;
  reason: string;
};

export type InstitutionalMassSyncInput = {
  record: InstitutionalMassSyncApiRecord;
  person: InstitutionalMassSyncPerson | null;
  ambiguousPerson: boolean;
  unsupportedDocument: boolean;
  existingByCode: InstitutionalMassSyncExistingRecord | null;
  personRecords: readonly InstitutionalMassSyncExistingRecord[];
  apiGroupSize: number;
  duplicateCode: boolean;
  maxCodesPerPersonForAuto?: number;
};

export function normalizeDocumentForMatch(value: string | null | undefined): string {
  return String(value ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function classifyInstitutionalAssociate(input: InstitutionalMassSyncInput): InstitutionalMassSyncDecision {
  const code = normalizeInstitutionalCode(input.record.externalCode) ?? "";
  const base = {
    code,
    personId: input.person?.id ?? null,
    existingRecordId: input.existingByCode?.id ?? null,
    sourceType: input.record.sourceType,
    sourceDescription: input.record.sourceDescription,
    safeToApply: false,
  } satisfies Omit<InstitutionalMassSyncDecision, "kind" | "reason">;

  if (input.duplicateCode) {
    return { ...base, kind: "DUPLICATE_CODE", reason: "Código repetido en la API para documentos distintos." };
  }
  if (SPECIAL_INSTITUTIONAL_CODES.has(code) || !isValidInstitutionalCode(code)) {
    return { ...base, kind: "SPECIAL_CODE", reason: "Código especial o fuera del formato institucional de 5 dígitos." };
  }
  if (input.unsupportedDocument) {
    return { ...base, kind: "UNSUPPORTED_DOCUMENT", reason: "Tipo de documento no soportado para conciliación automática." };
  }
  if (input.ambiguousPerson) {
    return { ...base, kind: "AMBIGUOUS_DOCUMENT", reason: "Más de una persona local coincide con el documento." };
  }
  if (!input.person) {
    return { ...base, kind: "PERSON_NOT_FOUND", reason: "El documento no existe en Afiliaciones." };
  }

  const existing = input.existingByCode;
  if (existing) {
    if (existing.personId != null && existing.personId !== input.person.id) {
      return { ...base, kind: "IDENTITY_CONFLICT", reason: "El código está vinculado a otra persona local." };
    }
    if (existing.linkStatus === "CONFLICT") {
      return { ...base, kind: "IDENTITY_CONFLICT", reason: "El registro local está marcado como CONFLICT." };
    }
    if (existing.linkStatus === "UNLINKED") {
      return {
        ...base,
        kind: "LINK_UNLINKED_RECORD",
        safeToApply: true,
        reason: "El registro existe sin persona; se vincula con identidad verificada.",
      };
    }
    if (existing.linkStatus === "LINKED" && existing.personId === input.person.id) {
      if (existing.sourceType !== input.record.sourceType) {
        return {
          ...base,
          kind: "STATUS_DIFFERENCE",
          reason: `Estado API ${input.record.sourceType} distinto del local ${existing.sourceType}; no se modifica en esta fase.`,
        };
      }
      return { ...base, kind: "MATCHED", reason: "Código ya conciliado." };
    }
    return { ...base, kind: "IDENTITY_CONFLICT", reason: "Estado local incompatible para actualización segura." };
  }

  if (input.personRecords.some((record) => record.linkStatus === "CONFLICT")) {
    return { ...base, kind: "IDENTITY_CONFLICT", reason: "La persona tiene registros institucionales en CONFLICT." };
  }

  const maxAuto = input.maxCodesPerPersonForAuto ?? DEFAULT_MAX_CODES_PER_PERSON_FOR_AUTO;
  if (input.apiGroupSize > maxAuto) {
    return {
      ...base,
      kind: "MULTIPLE_CODES",
      reason: `La persona tiene ${input.apiGroupSize} códigos en la API; supera el límite automático de ${maxAuto}.`,
    };
  }

  if (input.person.associateCode?.trim()) {
    return {
      ...base,
      kind: "INTERNAL_CODE_PRESENT",
      safeToApply: true,
      reason: "La persona tiene código interno; se agrega el código oficial sin sobrescribirlo.",
    };
  }

  if (input.personRecords.length > 0 || input.apiGroupSize > 1) {
    return {
      ...base,
      kind: "MISSING_ASSOCIATE_RECORD",
      safeToApply: true,
      reason: "La persona tiene otras incorporaciones; se agrega el registro faltante preservando el histórico.",
    };
  }

  return {
    ...base,
    kind: "MISSING_CODE",
    safeToApply: true,
    reason: "La persona no tiene código oficial; se agrega el registro institucional.",
  };
}

export function isSafeMassSyncDecision(decision: InstitutionalMassSyncDecision): boolean {
  return decision.safeToApply;
}
