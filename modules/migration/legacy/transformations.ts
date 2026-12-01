/**
 * Transformaciones puras y deterministas legacy → nuevo modelo.
 *
 * Reglas de diseño:
 * - Sin efectos colaterales, sin Date.now()/Math.random(), sin acceso a BD.
 * - Entrada y salida deterministas: misma entrada → misma salida.
 * - Consolidan las reglas dispersas en migracion-fase1/2/3/parche.ts.
 */

import type {
  AffiliateType,
  ApplicationStatus,
  DocumentCategory,
  DocumentType,
  EndorsementStatus,
  Gender,
  LegacyFicha,
} from "./types";

/** Normaliza texto: quita tildes, mayúsculas y espacios sobrantes. */
export function normalizeStr(value: string | null | undefined): string {
  if (!value) return "";
  return String(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toUpperCase();
}

/** Une los mapeos divergentes de fase1/fase3/parche en uno solo. */
export function mapDocumentType(oldType: string | null | undefined): DocumentType {
  if (!oldType) return "OTHER";
  const type = String(oldType).trim().toUpperCase().replace(/\./g, "");
  if (type === "DNI" || type === "1") return "DNI";
  if (type === "CE" || type === "2" || type === "4") return "CE";
  if (type === "PAS" || type === "PASSPORT" || type === "3" || type === "7") return "PASSPORT";
  return "OTHER";
}

/** Mapeo de género legacy → enum Gender. */
export function mapGender(genero: string | null | undefined): Gender {
  const g = normalizeStr(genero);
  if (g === "M" || g === "MASCULINO") return "MALE";
  if (g === "F" || g === "FEMENINO") return "FEMALE";
  return "OTHER";
}

/** Modalidad legacy → AffiliateType. */
export function mapAffiliateType(modalidad: string | null | undefined): AffiliateType {
  return normalizeStr(modalidad) === "E" ? "STUDENT" : "ACTIVE";
}

export interface Statuses {
  appStatus: ApplicationStatus;
  sponsorStatus: EndorsementStatus;
}

/**
 * Mapea `estado` legacy a los estados del expediente y del aval.
 *
 * Regla consolidada de migracion-fase3.ts (determineStatuses):
 *   N/A → REJECTED · P → PENDING · E/VA/VL → UNDER_EVALUACION · I → COMPLETED.
 *
 * Es la regla canónica porque el vocabulario legacy real es I/A/N/P/E (ver
 * análisis de divergencia en docs/MIGRATION_SIMULATION_PLAN.md).
 */
export function determineStatuses(estadoLegacy: string | null | undefined): Statuses {
  const s = normalizeStr(estadoLegacy) || "P";
  if (s === "N" || s === "A") return { appStatus: "REJECTED", sponsorStatus: "REJECTED" };
  if (s === "P") return { appStatus: "PENDING", sponsorStatus: "PENDING" };
  if (s === "E" || s === "VA" || s === "VL") return { appStatus: "UNDER_EVALUACION", sponsorStatus: "PENDING" };
  if (s === "I") return { appStatus: "COMPLETED", sponsorStatus: "APPROVED" };
  return { appStatus: "UNDER_EVALUACION", sponsorStatus: "PENDING" };
}

/**
 * Regla histórica de migracion-parche.ts (mapAppStatus), preservada sólo para
 * comparación y evidencia. Usa un vocabulario de estados distinto (R/O/A) que
 * no coincide con el dataset legacy real (I/A/N/P/E).
 */
export function determineStatusesPatch(estadoLegacy: string | null | undefined, estadopago: string | null | undefined): ApplicationStatus {
  const s = normalizeStr(estadoLegacy) || "P";
  if (s === "R") return "REJECTED";
  if (s === "O") return "OBSERVED";
  if (s === "A") {
    if (estadopago && normalizeStr(estadopago).includes("PAGADO")) return "COMPLETED";
    return "READY_FOR_PAYMENT";
  }
  return "UNDER_EVALUACION";
}

export interface StatusComparison {
  fase3: ApplicationStatus;
  patch: ApplicationStatus;
}

/** Compara las dos reglas históricas de estado en memoria (sin BD). */
export function compareStatusRules(estadoLegacy: string | null | undefined, estadopago: string | null | undefined): StatusComparison {
  return {
    fase3: determineStatuses(estadoLegacy).appStatus,
    patch: determineStatusesPatch(estadoLegacy, estadopago),
  };
}

export interface ParsedName {
  first: string;
  paternal: string;
  maternal: string;
}

/**
 * Descompone un nombre completo legacy ("Apellido1 Apellido2 Nombres") en
 * componentes. Determinista y sin depender de orden accidental.
 */
export function parseFullName(fullName: string | null | undefined): ParsedName {
  const parts = (fullName ?? "").trim().replace(/\s+/g, " ").split(" ").filter(Boolean);
  if (parts.length === 0) return { first: "Aval", paternal: "Por Definir", maternal: "" };
  if (parts.length === 1) return { first: parts[0], paternal: "", maternal: "" };
  if (parts.length === 2) return { first: parts[1], paternal: parts[0], maternal: "" };
  return { paternal: parts[0], maternal: parts[1], first: parts.slice(2).join(" ") };
}

export interface Phones {
  mainPhone: string | null;
  landline: string | null;
}

/**
 * Resuelve teléfonos sin fabricar el placeholder "000000000".
 * Si no hay celular ni fijo devuelve null (el llamador decide no crear contacto).
 */
export function resolvePhones(celular: string | null | undefined, telefono: string | null | undefined): Phones | null {
  const cel = cleanPhone(celular);
  const fijo = cleanPhone(telefono);
  if (!cel && !fijo) return null;
  const mainPhone = cel ?? fijo;
  const landline = cel && fijo ? fijo : null;
  return { mainPhone, landline };
}

function cleanPhone(value: string | null | undefined): string | null {
  if (!value) return null;
  const cleaned = String(value).trim();
  if (!cleaned || cleaned === "0" || cleaned === "00" || cleaned === "000000000") return null;
  return cleaned;
}

/**
 * Código de seguimiento determinista (sin Date.now()). `fichnro` es único y
 * estable entre ejecuciones, lo que hace reproducible el código.
 */
export function resolveTrackingCode(fichnro: number): string {
  return `LEGACY-${fichnro}`;
}

/**
 * Código de expediente determinista. Ante colisión usa un sufijo derivado de
 * `fichnro` (estable), en lugar de un sufijo temporal.
 */
export function resolveApplicationCode(nroficha: string | null | undefined, fichnro: number): string {
  const base = nroficha ? String(nroficha).trim() : "";
  return base || `LEGACY-${fichnro}`;
}

export interface DocumentReference {
  fileName: string;
  category: DocumentCategory;
}

/**
 * Referencias documentales deterministas derivadas de `app_ficha`.
 *
 * Orden y precedencia fijos (fotoper → documentoadj → cv → DJ → carta →
 * voucher). Se descartan referencias vacías o genéricas y se deduplican
 * por nombre de archivo conservando la primera categoría.
 *
 * Nota: `comprobante` es una marca de estado legacy ("01"/"03"), no un
 * nombre de archivo, por lo que el comprobante de pago se deriva
 * exclusivamente de `voucher`.
 */
export function buildDocumentReferences(ficha: LegacyFicha): DocumentReference[] {
  const sources: Array<{ name: string | null | undefined; category: DocumentCategory }> = [
    { name: ficha.fotoper, category: "OTHER" },
    { name: ficha.documentoadj, category: "ID_DOCUMENT" },
    { name: ficha.cv_documento, category: "CV" },
    { name: ficha.declaracion_jurada, category: "SWORN_DECLARATION" },
    { name: ficha.carta, category: "RECOMMENDATION_LETTER" },
    { name: ficha.voucher, category: "PAYMENT_VOUCHER" },
  ];

  const seen = new Set<string>();
  const result: DocumentReference[] = [];
  for (const source of sources) {
    const name = cleanFileName(source.name);
    if (!name || !isValidDocumentReference(name)) continue;
    if (seen.has(name)) continue;
    seen.add(name);
    result.push({ fileName: name, category: source.category });
  }
  return result;
}

/** Nombres de archivo que NO deben generar un registro documental. */
const GENERIC_FILE_NAMES = new Set([
  "index.php",
  "index.html",
  "sinfoto.jpg",
  "sin_foto.jpg",
  "nofoto.jpg",
  "default.jpg",
  "default.png",
  "avatar.png",
  "user.png",
  ".htaccess",
]);

/** Rechaza referencias vacías, genéricas o claramente inválidas ("01", "03"). */
export function isValidDocumentReference(fileName: string): boolean {
  const trimmed = fileName.trim();
  if (!trimmed) return false;
  if (GENERIC_FILE_NAMES.has(trimmed.toLowerCase())) return false;
  if (/^\d{1,2}$/.test(trimmed)) return false;
  return true;
}

function cleanFileName(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = String(value).trim();
  return trimmed || null;
}
