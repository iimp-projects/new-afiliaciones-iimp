import type { SiePersonClassification, SiePersonSituation } from "@/modules/afiliaciones/associates-integration/Models/SiePersonLookup";
import { formatCalendarDate } from "@/modules/shared/Utils/formatPeruDateTime";
import type {
  InstitutionalPersonLookupErrorResult,
  LookupSafePerson,
} from "./institutionalPersonLookupApi";

export const DOCUMENT_TYPE_OPTIONS = [
  { value: "DNI", label: "DNI" },
  { value: "CE", label: "Carné de extranjería" },
  { value: "PASSPORT", label: "Pasaporte" },
] as const;

export function documentTypeLabel(value: string | null | undefined): string {
  if (value === "DNI") return "DNI";
  if (value === "CE") return "Carné de extranjería";
  if (value === "PASSPORT" || value === "PASAPORTE") return "Pasaporte";
  return "Documento";
}

export function classificationLabel(classification: SiePersonClassification): string {
  switch (classification) {
    case "NUEVO":
      return "Sin membresía";
    case "REINGRESO":
      return "Reincorporación";
    case "ASOCIADO_EXISTENTE":
      return "Asociado existente";
    case "BLOQUEADO":
      return "Bloqueado";
    case "REVISION_MANUAL":
      return "Revisión manual";
    default:
      return "Revisión manual";
  }
}

export function classificationTone(classification: SiePersonClassification): {
  badgeClass: string;
  calloutClass: string;
} {
  switch (classification) {
    case "NUEVO":
      return {
        badgeClass: "border-sky-200 bg-sky-50 text-sky-700",
        calloutClass: "border-sky-200 bg-sky-50 text-sky-900",
      };
    case "ASOCIADO_EXISTENTE":
      return {
        badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-700",
        calloutClass: "border-emerald-200 bg-emerald-50 text-emerald-900",
      };
    case "BLOQUEADO":
      return {
        badgeClass: "border-red-200 bg-red-50 text-red-700",
        calloutClass: "border-red-200 bg-red-50 text-red-900",
      };
    case "REINGRESO":
    case "REVISION_MANUAL":
    default:
      return {
        badgeClass: "border-amber-200 bg-amber-50 text-amber-800",
        calloutClass: "border-amber-200 bg-amber-50 text-amber-900",
      };
  }
}

export function classificationGuidance(classification: SiePersonClassification): string {
  switch (classification) {
    case "NUEVO":
      return "La persona se encuentra registrada en SIE y puede ser evaluada para una nueva incorporación.";
    case "REINGRESO":
      return "La persona tiene antecedentes institucionales. Corresponde evaluar una reincorporación.";
    case "ASOCIADO_EXISTENTE":
      return "La persona ya cuenta con un registro institucional.";
    case "BLOQUEADO":
      return "La persona no puede continuar con una nueva incorporación.";
    case "REVISION_MANUAL":
    default:
      return "La información requiere revisión manual antes de continuar.";
  }
}

const BLOCKER_LABELS: Record<string, string> = {
  PERSONA_DADA_DE_BAJA: "Persona dada de baja en el padrón institucional.",
  PERSONA_FALLECIDA: "Persona registrada como fallecida.",
  MULTIPLES_REGISTROS_VIGENTES: "Existen múltiples registros institucionales vigentes.",
  INCONSISTENCIA_REGISTROS: "Los registros institucionales no coinciden entre sí.",
  ESTADO_DESCONOCIDO: "El estado institucional no es reconocido.",
  FICHA_PERSONA_INCOMPLETA: "La ficha de la persona está incompleta en el padrón.",
};

export function blockerLabel(code: string): string {
  return BLOCKER_LABELS[code] ?? code;
}

export function buildPersonName(person: LookupSafePerson): string {
  const parts = [person.nombres, person.apellidoPaterno, person.apellidoMaterno]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part));
  return parts.length ? parts.join(" ") : "Sin nombre registrado";
}

export function situationStatusText(situation: SiePersonSituation): string {
  if (situation.estadoDescripcion && situation.estado) {
    return `${situation.estadoDescripcion} (${situation.estado})`;
  }
  return situation.estadoDescripcion ?? situation.estado ?? "No registra";
}

export function dateText(value: string | null): string {
  return value ? formatCalendarDate(value) : "No registra";
}

export function presentLookupError(error: InstitutionalPersonLookupErrorResult): string {
  switch (error.code) {
    case "INVALID_REQUEST": {
      const issue = error.issues?.find((item) => item.path.includes("numeroDocumento")) ?? error.issues?.[0];
      return issue?.message ?? "Revisa el tipo y número de documento.";
    }
    case "UNAUTHENTICATED":
      return "Tu sesión expiró. Vuelve a iniciar sesión.";
    case "FORBIDDEN_INTERNAL":
      return "No tienes permiso para consultar el maestro institucional.";
    case "FEATURE_DISABLED":
      return "La consulta institucional no está habilitada.";
    case "CONFIGURATION_ERROR":
      return "La consulta institucional no está configurada. Contacta a soporte.";
    case "RATE_LIMITED":
    case "SIE_RATE_LIMITED":
      return "Se alcanzó el límite de consultas. Espera un momento antes de reintentar.";
    case "SIE_TIMEOUT":
      return "El servicio institucional no respondió a tiempo.";
    case "SIE_ENDPOINT_NOT_FOUND":
      return "El servicio de consulta no está disponible en la configuración actual.";
    case "SIE_CONNECTION":
    case "NETWORK_ERROR":
      return "No se pudo conectar con el servicio de consulta.";
    case "SIE_AUTHENTICATION":
    case "SIE_FORBIDDEN":
    case "SIE_BAD_REQUEST":
    case "SIE_SERVER_ERROR":
    case "SIE_UNAVAILABLE":
    case "SIE_INVALID_RESPONSE":
    case "SERVICE_UNAVAILABLE":
    case "INVALID_RESPONSE":
    case "REQUEST_ERROR":
      return "No fue posible consultar el maestro institucional. Intenta nuevamente.";
    default:
      return error.message || "Ocurrió un error al consultar el maestro institucional.";
  }
}

export function shouldShowCorrelationId(error: InstitutionalPersonLookupErrorResult): boolean {
  if (!error.correlationId) return false;
  return !["UNAUTHENTICATED", "FORBIDDEN_INTERNAL", "INVALID_REQUEST", "FEATURE_DISABLED"].includes(error.code);
}

export function cooldownSecondsFromError(error: InstitutionalPersonLookupErrorResult): number {
  if (error.code !== "RATE_LIMITED" && error.code !== "SIE_RATE_LIMITED") return 0;
  return error.retryAfterSeconds ?? 60;
}
