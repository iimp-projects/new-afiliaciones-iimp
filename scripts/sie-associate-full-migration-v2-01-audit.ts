/**
 * SIE-ASSOCIATE-FULL-MIGRATION-V2-01 — Auditoría y conciliación READ-ONLY.
 *
 * - Extrae el universo completo de asociados desde la API institucional de
 *   PRODUCCIÓN (`POST /ventas/asociados/lista`, paginado 500, sin filtro Tipo),
 *   incluyendo el nuevo campo `Vigente` (disponible desde 09-12-2026).
 * - Verifica la integridad de la extracción (páginas, totales, duplicados,
 *   documentos inválidos/ambiguos, códigos con identidades distintas, múltiples
 *   códigos vigentes, estados desconocidos, errores de transporte/429).
 * - Concilia contra la base local (solo lectura) y clasifica diferencias.
 *
 * NO escribe en SIE, en PostgreSQL, ni en ningún ambiente. No persiste datos
 * personales: solo códigos institucionales y hashes de identidad documental.
 */
import "dotenv/config";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";

const PROD_BASE_URL = "https://secure2.iimp.org:8443/servicio-eventos/api";
const PAGE_SIZE = 500;
const REQUEST_GAP_MS = 1_200;
const MAX_PAGES = 200;
const REPORT_DIR = join(process.cwd(), "reports", "sie-associate-full-migration-v2-01");

const VALID_DOC_TYPES = new Set(["0", "1", "4", "6", "7", "A"]);
const VALID_STATUSES = new Set(["A", "E", "T", "V", "H", "F", "R", "X", "U"]);
const CURRENT_STATUSES = new Set(["A", "E", "T", "V", "H"]);
const STATUS_NAMES: Record<string, string> = {
  A: "Activo", E: "Estudiante", T: "Adherente", V: "Vitalicio", H: "Honorario",
  F: "Fallecido", R: "Renunciante", X: "Separado", U: "Anulado",
};
const DOC_TYPE_TO_ENUM: Record<string, string> = { "1": "DNI", "4": "CE", "7": "PASSPORT" };
const DOC_TYPE_NAMES: Record<string, string> = {
  "0": "No domiciliado", "1": "DNI", "4": "Carné de extranjería", "6": "RUC",
  "7": "Pasaporte", "A": "Carné diplomático",
};

type ApiRecord = {
  documentType: string;
  documentNumber: string;
  code: string;
  tipo: string;
  tipoDescripcion: string | null;
  vigente: boolean;
  vigentePresent: boolean;
  nombres: string | null;
  apellidoPaterno: string | null;
  apellidoMaterno: string | null;
};

type RawRow = Record<string, unknown>;

function sha(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function toApiRecord(raw: RawRow): ApiRecord {
  const code = text(raw.Codigo);
  const documentType = text(raw.TipoDocumento);
  const documentNumber = text(raw.NumDocumento);
  const tipo = text(raw.Tipo);
  const tipoDescripcion = text(raw.TipoDescripcion) || null;
  const vigente = raw.Vigente === true;
  const vigentePresent = typeof raw.Vigente === "boolean";
  const nombres = text(raw.Nombres) || null;
  const apellidoPaterno = text(raw.ApellidoPaterno) || null;
  const apellidoMaterno = text(raw.ApellidoMaterno) || null;
  return { documentType, documentNumber, code, tipo, tipoDescripcion, vigente, vigentePresent, nombres, apellidoPaterno, apellidoMaterno };
}

function docKey(documentType: string, documentNumber: string): string {
  return `${documentType}|${documentNumber}`;
}

function normalizeDocument(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function normalizeName(value: string | null | undefined): string {
  if (!value) return "";
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

function namesDiffer(
  record: Pick<ApiRecord, "nombres" | "apellidoPaterno" | "apellidoMaterno">,
  person: Pick<LocalPerson, "firstName" | "paternalLastName" | "maternalLastName">,
): boolean {
  if (record.nombres && person.firstName && normalizeName(record.nombres) !== normalizeName(person.firstName)) return true;
  if (record.apellidoPaterno && person.paternalLastName && normalizeName(record.apellidoPaterno) !== normalizeName(person.paternalLastName)) return true;
  if (record.apellidoMaterno && person.maternalLastName && normalizeName(record.apellidoMaterno) !== normalizeName(person.maternalLastName)) return true;
  return false;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

type LoginBody = { token: string; expiraEnSegundos: number };

async function login(user: string, password: string): Promise<string> {
  const response = await fetch(`${PROD_BASE_URL}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ usuario: user, clave: password }),
  });
  if (!response.ok) {
    throw new Error(`LOGIN_FAILED: HTTP ${response.status}`);
  }
  const body = (await response.json()) as Partial<LoginBody>;
  if (typeof body.token !== "string" || !body.token || !Number.isInteger(body.expiraEnSegundos) || (body.expiraEnSegundos as number) <= 30) {
    throw new Error("LOGIN_INVALID_TOKEN");
  }
  return body.token as string;
}

async function fetchPage(token: string, page: number): Promise<{ meta: { pagina: number; tamanioPagina: number; totalRegistros: number; totalPaginas: number }; rows: RawRow[] }> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const response = await fetch(`${PROD_BASE_URL}/ventas/asociados/lista`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ Pagina: page, TamanioPagina: PAGE_SIZE }),
    });
    if (response.status === 429) {
      const retryAfter = Number(response.headers.get("retry-after"));
      const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : Math.min(60_000, 2_000 * 2 ** attempt);
      await sleep(waitMs);
      continue;
    }
    if (!response.ok) {
      throw new Error(`PAGE_${page}_HTTP_${response.status}`);
    }
    const body = (await response.json()) as { Pagina?: number; TamanioPagina?: number; TotalRegistros?: number; TotalPaginas?: number; Asociados?: RawRow[] };
    if (!Array.isArray(body.Asociados)) {
      throw new Error(`PAGE_${page}_INVALID_RESPONSE`);
    }
    return {
      meta: {
        pagina: typeof body.Pagina === "number" ? body.Pagina : page,
        tamanioPagina: typeof body.TamanioPagina === "number" ? body.TamanioPagina : PAGE_SIZE,
        totalRegistros: typeof body.TotalRegistros === "number" ? body.TotalRegistros : -1,
        totalPaginas: typeof body.TotalPaginas === "number" ? body.TotalPaginas : -1,
      },
      rows: body.Asociados,
    };
  }
  throw new Error(`PAGE_${page}_RATE_LIMITED`);
}

async function extractUniverse(user: string, password: string): Promise<{ records: ApiRecord[]; pages: number; perPageMeta: Array<{ page: number; totalRegistros: number; totalPaginas: number; rows: number }>; errors: string[] }> {
  const token = await login(user, password);
  const first = await fetchPage(token, 1);
  const declaredPages = first.meta.totalPaginas;
  if (declaredPages < 1 || declaredPages > MAX_PAGES) {
    throw new Error(`DECLARED_PAGES_INVALID: ${declaredPages}`);
  }
  const records: ApiRecord[] = [];
  const perPageMeta: Array<{ page: number; totalRegistros: number; totalPaginas: number; rows: number }> = [];
  const errors: string[] = [];

  const collect = (raw: RawRow[]): ApiRecord[] => raw.map(toApiRecord);
  records.push(...collect(first.rows));
  perPageMeta.push({ page: 1, totalRegistros: first.meta.totalRegistros, totalPaginas: first.meta.totalPaginas, rows: first.rows.length });

  for (let page = 2; page <= declaredPages; page += 1) {
    await sleep(REQUEST_GAP_MS);
    let result;
    try {
      result = await fetchPage(token, page);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(message);
      throw error;
    }
    records.push(...collect(result.rows));
    perPageMeta.push({ page, totalRegistros: result.meta.totalRegistros, totalPaginas: result.meta.totalPaginas, rows: result.rows.length });
  }
  return { records, pages: declaredPages, perPageMeta, errors };
}

type Integrity = {
  declaredTotal: number;
  receivedTotal: number;
  missingPages: number[];
  totalRegistrosChanges: Array<{ page: number; totalRegistros: number }>;
  totalPaginasChanges: Array<{ page: number; totalPaginas: number }>;
  incompletePages: Array<{ page: number; rows: number; expected: number }>;
  duplicateCodes: Array<{ code: string; identities: number }>;
  codeWithMultipleIdentities: Array<{ code: string; documents: number }>;
  invalidDocuments: number;
  invalidDocumentSamples: Array<{ code: string; documentType: string }>;
  unknownDocumentTypes: Array<{ type: string; count: number }>;
  unknownStatuses: Array<{ tipo: string; count: number }>;
  missingVigenteField: number;
  recordsWithoutDocument: number;
};

function checkIntegrity(records: ApiRecord[], perPageMeta: Array<{ page: number; totalRegistros: number; totalPaginas: number; rows: number }>): Integrity {
  const declaredTotal = perPageMeta[0]?.totalRegistros ?? -1;
  const declaredPages = perPageMeta[0]?.totalPaginas ?? -1;
  const receivedTotal = records.length;

  const missingPages: number[] = [];
  const seenPages = new Set(perPageMeta.map((p) => p.page));
  for (let page = 1; page <= declaredPages; page += 1) if (!seenPages.has(page)) missingPages.push(page);

  const totalRegistrosChanges = perPageMeta.filter((p) => p.totalRegistros !== declaredTotal).map((p) => ({ page: p.page, totalRegistros: p.totalRegistros }));
  const totalPaginasChanges = perPageMeta.filter((p) => p.totalPaginas !== declaredPages).map((p) => ({ page: p.page, totalPaginas: p.totalPaginas }));

  const incompletePages: Array<{ page: number; rows: number; expected: number }> = [];
  for (const p of perPageMeta) {
    if (p.page < declaredPages && p.rows !== PAGE_SIZE) incompletePages.push({ page: p.page, rows: p.rows, expected: PAGE_SIZE });
  }

  const codeToDocs = new Map<string, Set<string>>();
  const docTypeToCount = new Map<string, number>();
  const statusToCount = new Map<string, number>();
  let missingVigenteField = 0;
  let invalidDocuments = 0;
  let recordsWithoutDocument = 0;
  const invalidDocumentSamples: Array<{ code: string; documentType: string }> = [];

  for (const record of records) {
    const idKey = docKey(record.documentType, normalizeDocument(record.documentNumber));
    const docs = codeToDocs.get(record.code) ?? new Set<string>();
    docs.add(idKey);
    codeToDocs.set(record.code, docs);

    docTypeToCount.set(record.documentType, (docTypeToCount.get(record.documentType) ?? 0) + 1);
    statusToCount.set(record.tipo, (statusToCount.get(record.tipo) ?? 0) + 1);
    if (!record.vigentePresent) missingVigenteField += 1;
    if (!record.documentNumber || !VALID_DOC_TYPES.has(record.documentType)) {
      invalidDocuments += 1;
      if (invalidDocumentSamples.length < 50) invalidDocumentSamples.push({ code: record.code, documentType: record.documentType });
    }
    if (!record.documentNumber) recordsWithoutDocument += 1;
  }

  const duplicateCodes = [...codeToDocs.entries()].filter(([, docs]) => docs.size > 1).map(([code, docs]) => ({ code, identities: docs.size }));
  const codeWithMultipleIdentities = [...codeToDocs.entries()].filter(([, docs]) => docs.size > 1).map(([code, docs]) => ({ code, documents: docs.size }));
  const unknownDocumentTypes = [...docTypeToCount.entries()].filter(([type]) => !VALID_DOC_TYPES.has(type)).map(([type, count]) => ({ type, count }));
  const unknownStatuses = [...statusToCount.entries()].filter(([tipo]) => !VALID_STATUSES.has(tipo)).map(([tipo, count]) => ({ tipo, count }));

  return {
    declaredTotal,
    receivedTotal,
    missingPages,
    totalRegistrosChanges,
    totalPaginasChanges,
    incompletePages,
    duplicateCodes,
    codeWithMultipleIdentities,
    invalidDocuments,
    invalidDocumentSamples,
    unknownDocumentTypes,
    unknownStatuses,
    missingVigenteField,
    recordsWithoutDocument,
  };
}

type PersonDocType = string;
type LocalPerson = { id: number; documentType: PersonDocType; documentNumber: string; associateCode: string | null; firstName: string; paternalLastName: string; maternalLastName: string | null };
type LocalRecord = {
  id: number;
  externalCode: string;
  sourceDocumentType: string | null;
  documentNumber: string | null;
  sourceType: string;
  sourceDescription: string | null;
  personId: number | null;
  linkStatus: string;
};

function buildLocalMaps(persons: LocalPerson[], records: LocalRecord[]) {
  const personByIdentity = new Map<string, LocalPerson[]>();
  for (const person of persons) {
    const key = docKey(person.documentType, normalizeDocument(person.documentNumber));
    const list = personByIdentity.get(key) ?? [];
    list.push(person);
    personByIdentity.set(key, list);
  }
  const recordByCode = new Map<string, LocalRecord>();
  const recordsByPerson = new Map<number, LocalRecord[]>();
  for (const record of records) {
    recordByCode.set(record.externalCode, record);
    if (record.personId != null) {
      const list = recordsByPerson.get(record.personId) ?? [];
      list.push(record);
      recordsByPerson.set(record.personId, list);
    }
  }
  const personIdByCode = new Map<string, number>();
  for (const record of records) if (record.personId != null) personIdByCode.set(record.externalCode, record.personId);
  return { personByIdentity, recordByCode, recordsByPerson, personIdByCode };
}

const MANIFEST_CATEGORIES = [
  "MATCH",
  "INSERT_PERSON",
  "INSERT_ASSOCIATE_CODE",
  "LINK_EXISTING_PERSON",
  "UPDATE_INSTITUTIONAL_STATUS",
  "UPDATE_CURRENT_CODE",
  "UPDATE_PERSONAL_DATA",
  "PRESERVE_HISTORICAL_CODE",
  "MULTIPLE_CURRENT_CODES",
  "IDENTITY_CONFLICT",
  "LOCAL_ONLY_RECORD",
  "UNSUPPORTED_DOCUMENT",
  "REQUIRES_REVIEW",
] as const;
type ManifestCategory = (typeof MANIFEST_CATEGORIES)[number];
type Counts = Record<ManifestCategory, number>;

function emptyCounts(): Counts {
  return Object.fromEntries(MANIFEST_CATEGORIES.map((c) => [c, 0])) as Counts;
}

type ManifestRow = { category: ManifestCategory; code: string; docType: string; docHash: string; personId: number | null; reason: string };

function classifyUniverse(
  apiRecords: ApiRecord[],
  local: ReturnType<typeof buildLocalMaps>,
): { counts: Counts; samples: Record<ManifestCategory, ManifestRow[]>; rowsByCategory: Record<ManifestCategory, ManifestRow[]> } {
  const counts = emptyCounts();
  const rowsByCategory = Object.fromEntries(MANIFEST_CATEGORIES.map((c) => [c, [] as ManifestRow[]])) as Record<ManifestCategory, ManifestRow[]>;

  const identities = new Map<string, ApiRecord[]>();
  for (const record of apiRecords) {
    const key = docKey(record.documentType, normalizeDocument(record.documentNumber));
    const list = identities.get(key) ?? [];
    list.push(record);
    identities.set(key, list);
  }

  const apiCodes = new Set<string>();
  for (const record of apiRecords) apiCodes.add(record.code);

  // Análisis por identidad para códigos vigentes.
  const identityVigente = new Map<string, ApiRecord[]>();
  for (const [key, list] of identities) {
    const vigente = list.filter((r) => r.vigente);
    identityVigente.set(key, vigente);
  }

  for (const record of apiRecords) {
    const idKey = docKey(record.documentType, normalizeDocument(record.documentNumber));
    const docHash = sha(idKey);
    const group = identities.get(idKey) ?? [record];
    const vigenteCodes = group.filter((r) => r.vigente);
    const multipleCurrent = vigenteCodes.length > 1;
    const isCurrentCode = multipleCurrent
      ? record.code === vigenteCodes.map((r) => r.code).sort((a, b) => Number(b) - Number(a))[0]
      : record.vigente;

    const enumType = DOC_TYPE_TO_ENUM[record.documentType];
    const localCandidates = enumType ? (local.personByIdentity.get(docKey(enumType, normalizeDocument(record.documentNumber))) ?? []) : [];
    const person = localCandidates.length === 1 ? localCandidates[0] : null;
    const localRecord = local.recordByCode.get(record.code) ?? null;

    if (multipleCurrent) {
      const base = { code: record.code, docType: record.documentType, docHash, personId: person?.id ?? null };
      if (isCurrentCode) {
        counts.MULTIPLE_CURRENT_CODES += 1;
        rowsByCategory.MULTIPLE_CURRENT_CODES.push({ ...base, category: "MULTIPLE_CURRENT_CODES", reason: "Código principal (mayor) entre múltiples Vigente=true; los demás se preservan para revisión institucional." });
      } else {
        counts.PRESERVE_HISTORICAL_CODE += 1;
        rowsByCategory.PRESERVE_HISTORICAL_CODE.push({ ...base, category: "PRESERVE_HISTORICAL_CODE", reason: "Código Vigente=true redundante (fusion pendiente en el IIMP); se preserva sin eliminar." });
      }
      continue;
    }

    if (!enumType) {
      counts.UNSUPPORTED_DOCUMENT += 1;
      rowsByCategory.UNSUPPORTED_DOCUMENT.push({ category: "UNSUPPORTED_DOCUMENT", code: record.code, docType: record.documentType, docHash, personId: person?.id ?? null, reason: `Tipo de documento institucional ${record.documentType} (${DOC_TYPE_NAMES[record.documentType] ?? "desconocido"}) sin equivalente en Person.documentType.` });
      continue;
    }

    if (localCandidates.length > 1) {
      counts.IDENTITY_CONFLICT += 1;
      rowsByCategory.IDENTITY_CONFLICT.push({ category: "IDENTITY_CONFLICT", code: record.code, docType: record.documentType, docHash, personId: null, reason: "Más de una persona local comparte el documento." });
      continue;
    }

    if (!person) {
      if (!localRecord) {
        counts.INSERT_PERSON += 1;
        rowsByCategory.INSERT_PERSON.push({ category: "INSERT_PERSON", code: record.code, docType: record.documentType, docHash, personId: null, reason: "Identidad sin persona local y código sin registro." });
      } else if (localRecord.personId == null) {
        counts.REQUIRES_REVIEW += 1;
        rowsByCategory.REQUIRES_REVIEW.push({ category: "REQUIRES_REVIEW", code: record.code, docType: record.documentType, docHash, personId: null, reason: "Código registrado localmente sin persona y sin identidad local que lo respalde." });
      } else {
        counts.REQUIRES_REVIEW += 1;
        rowsByCategory.REQUIRES_REVIEW.push({ category: "REQUIRES_REVIEW", code: record.code, docType: record.documentType, docHash, personId: localRecord.personId, reason: "Código vinculado a persona pero el documento no coincide por tipo de documento local." });
      }
      continue;
    }

    // persona local resuelta
    if (!localRecord) {
      const personRecords = local.recordsByPerson.get(person.id) ?? [];
      if (personRecords.length > 0) {
        counts.INSERT_ASSOCIATE_CODE += 1;
        rowsByCategory.INSERT_ASSOCIATE_CODE.push({ category: "INSERT_ASSOCIATE_CODE", code: record.code, docType: record.documentType, docHash, personId: person.id, reason: "Código nuevo para persona que ya tiene otros códigos; se agrega preservando el histórico." });
      } else {
        counts.INSERT_ASSOCIATE_CODE += 1;
        rowsByCategory.INSERT_ASSOCIATE_CODE.push({ category: "INSERT_ASSOCIATE_CODE", code: record.code, docType: record.documentType, docHash, personId: person.id, reason: "Código nuevo para persona sin códigos institucionales." });
      }
      continue;
    }

    // registro local existe por código
    if (localRecord.personId == null) {
      counts.LINK_EXISTING_PERSON += 1;
      rowsByCategory.LINK_EXISTING_PERSON.push({ category: "LINK_EXISTING_PERSON", code: record.code, docType: record.documentType, docHash, personId: person.id, reason: "Registro local sin persona; se vincula a la identidad resuelta." });
      continue;
    }
    if (localRecord.personId !== person.id) {
      counts.IDENTITY_CONFLICT += 1;
      rowsByCategory.IDENTITY_CONFLICT.push({ category: "IDENTITY_CONFLICT", code: record.code, docType: record.documentType, docHash, personId: localRecord.personId, reason: "El código está vinculado a una persona local distinta a la identidad documental." });
      continue;
    }
    if (localRecord.linkStatus === "CONFLICT") {
      counts.IDENTITY_CONFLICT += 1;
      rowsByCategory.IDENTITY_CONFLICT.push({ category: "IDENTITY_CONFLICT", code: record.code, docType: record.documentType, docHash, personId: person.id, reason: "Registro local en CONFLICT." });
      continue;
    }

    // vinculado correctamente
    const statusDiffers = localRecord.sourceType !== record.tipo;
    const isCurrentByLocal = CURRENT_STATUSES.has(localRecord.sourceType);
    const currentCodeDiffers = isCurrentByLocal !== isCurrentCode;
    if (statusDiffers) {
      counts.UPDATE_INSTITUTIONAL_STATUS += 1;
      rowsByCategory.UPDATE_INSTITUTIONAL_STATUS.push({ category: "UPDATE_INSTITUTIONAL_STATUS", code: record.code, docType: record.documentType, docHash, personId: person.id, reason: `Estado API ${record.tipo} (${record.tipoDescripcion ?? ""}) distinto del local ${localRecord.sourceType}.` });
      continue;
    }
    if (currentCodeDiffers) {
      counts.UPDATE_CURRENT_CODE += 1;
      rowsByCategory.UPDATE_CURRENT_CODE.push({ category: "UPDATE_CURRENT_CODE", code: record.code, docType: record.documentType, docHash, personId: person.id, reason: "La condición de código vigente difiere del estado local (Vigente + Tipo)." });
      continue;
    }
    if (namesDiffer(record, person)) {
      counts.UPDATE_PERSONAL_DATA += 1;
      rowsByCategory.UPDATE_PERSONAL_DATA.push({ category: "UPDATE_PERSONAL_DATA", code: record.code, docType: record.documentType, docHash, personId: person.id, reason: "Nombres/apellidos difieren entre la API institucional y la persona local." });
      continue;
    }
    counts.MATCH += 1;
    rowsByCategory.MATCH.push({ category: "MATCH", code: record.code, docType: record.documentType, docHash, personId: person.id, reason: "Código conciliado." });
  }

  const localOnlyCodes: LocalRecord[] = [];
  for (const [code, record] of local.recordByCode) {
    if (!apiCodes.has(code)) localOnlyCodes.push(record);
  }
  for (const record of localOnlyCodes) {
    counts.LOCAL_ONLY_RECORD += 1;
    rowsByCategory.LOCAL_ONLY_RECORD.push({ category: "LOCAL_ONLY_RECORD", code: record.externalCode, docType: record.sourceDocumentType ?? "", docHash: sha(docKey(record.sourceDocumentType ?? "", record.documentNumber ?? "")), personId: record.personId, reason: "Registro local sin correspondencia en la API institucional (no candidato a eliminación)." });
  }

  const samples = Object.fromEntries(MANIFEST_CATEGORIES.map((c) => [c, (rowsByCategory[c] ?? []).slice(0, 20)])) as Record<ManifestCategory, ManifestRow[]>;

  return { counts, samples, rowsByCategory };
}

function countByStatus(records: ApiRecord[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const record of records) out[record.tipo] = (out[record.tipo] ?? 0) + 1;
  return out;
}

function countByDocType(records: ApiRecord[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const record of records) out[record.documentType] = (out[record.documentType] ?? 0) + 1;
  return out;
}

function identityMetrics(records: ApiRecord[]) {
  const identities = new Map<string, ApiRecord[]>();
  for (const record of records) {
    const key = docKey(record.documentType, normalizeDocument(record.documentNumber));
    const list = identities.get(key) ?? [];
    list.push(record);
    identities.set(key, list);
  }
  let personsWithVigente = 0;
  let personsWithoutVigente = 0;
  let personsWithMultipleCodes = 0;
  let multipleCurrentIdentities = 0;
  const multiCodeDistribution: Record<number, number> = {};
  for (const [, list] of identities) {
    if (list.length > 1) {
      personsWithMultipleCodes += 1;
      multiCodeDistribution[list.length] = (multiCodeDistribution[list.length] ?? 0) + 1;
    }
    const vigente = list.filter((r) => r.vigente);
    if (vigente.length > 1) multipleCurrentIdentities += 1;
    if (vigente.length > 0) personsWithVigente += 1;
    else personsWithoutVigente += 1;
  }
  const historicalCodes = records.filter((r) => !r.vigente).length;
  const vigenteCodes = records.filter((r) => r.vigente).length;
  return {
    uniqueDocuments: identities.size,
    personsWithVigente,
    personsWithoutVigente,
    personsWithMultipleCodes,
    multipleCurrentIdentities,
    historicalCodes,
    vigenteCodes,
    multiCodeDistribution,
  };
}

function main(): void {
  mkdirSync(REPORT_DIR, { recursive: true });
  const user = process.env.ASSOCIATES_API_USER ?? "";
  const password = process.env.ASSOCIATES_API_PASSWORD ?? "";
  if (!user || !password) {
    throw new Error("Faltan ASSOCIATES_API_USER / ASSOCIATES_API_PASSWORD.");
  }

  const prisma = new PrismaClient();

  const run = async (): Promise<void> => {
    console.log(`[audit] Extrayendo universo PROD: ${PROD_BASE_URL} (tamaño página ${PAGE_SIZE}).`);
    const firstPass = await extractUniverse(user, password);
    const firstIntegrity = checkIntegrity(firstPass.records, firstPass.perPageMeta);
    const universeChanged = firstIntegrity.totalRegistrosChanges.length > 0 || firstIntegrity.totalPaginasChanges.length > 0 || firstIntegrity.missingPages.length > 0 || firstIntegrity.receivedTotal !== firstIntegrity.declaredTotal;

    let secondPass: { records: ApiRecord[]; perPageMeta: Array<{ page: number; totalRegistros: number; totalPaginas: number; rows: number }> } | null = null;
    let secondIntegrity: Integrity | null = null;
    if (universeChanged) {
      console.log("[audit] Universo cambió durante la primera pasada; ejecutando segunda extracción de verificación.");
      await sleep(REQUEST_GAP_MS);
      const second = await extractUniverse(user, password);
      secondPass = { records: second.records, perPageMeta: second.perPageMeta };
      secondIntegrity = checkIntegrity(second.records, second.perPageMeta);
    }

    const records = secondPass?.records ?? firstPass.records;
    const integrity = secondIntegrity ?? firstIntegrity;
    const uniqueCodes = new Set(records.map((r) => r.code)).size;

    console.log(`[audit] API: ${records.length} registros, ${uniqueCodes} códigos únicos, ${identityMetrics(records).uniqueDocuments} documentos únicos.`);
    console.log("[audit] Leyendo base local (solo lectura).");

    const [persons, localRecords] = await Promise.all([
      prisma.person.findMany({ where: { deletedAt: null }, select: { id: true, documentType: true, documentNumber: true, associateCode: true, firstName: true, paternalLastName: true, maternalLastName: true } }),
      prisma.sieAssociateRecord.findMany({ where: { provider: "SIE" }, select: { id: true, externalCode: true, sourceDocumentType: true, documentNumber: true, sourceType: true, sourceDescription: true, personId: true, linkStatus: true } }),
    ]);

    const localMaps = buildLocalMaps(
      persons.map((p) => ({ id: p.id, documentType: p.documentType, documentNumber: p.documentNumber, associateCode: p.associateCode, firstName: p.firstName, paternalLastName: p.paternalLastName, maternalLastName: p.maternalLastName })),
      localRecords.map((r) => ({ id: r.id, externalCode: r.externalCode, sourceDocumentType: r.sourceDocumentType, documentNumber: r.documentNumber, sourceType: r.sourceType, sourceDescription: r.sourceDescription, personId: r.personId, linkStatus: r.linkStatus })),
    );

    const manifest = classifyUniverse(records, localMaps);

    const localUniqueCodes = new Set(localRecords.map((r) => r.externalCode)).size;
    const localUniqueDocuments = new Set(localRecords.map((r) => docKey(r.sourceDocumentType ?? "", normalizeDocument(r.documentNumber ?? "")))).size;
    const localPersonsWithRecords = new Set(localRecords.filter((r) => r.personId != null).map((r) => r.personId as number)).size;
    const localByStatus: Record<string, number> = {};
    for (const r of localRecords) localByStatus[r.sourceType] = (localByStatus[r.sourceType] ?? 0) + 1;
    const localPersonsWithCurrentCode = new Set(localRecords.filter((r) => CURRENT_STATUSES.has(r.sourceType)).map((r) => r.personId).filter((id): id is number => id != null)).size;
    const localPersonsWithMultipleCodes = (() => {
      const m = new Map<number, number>();
      for (const r of localRecords) if (r.personId != null) m.set(r.personId, (m.get(r.personId) ?? 0) + 1);
      return [...m.values()].filter((n) => n > 1).length;
    })();
    const localHistoricalCodes = localRecords.filter((r) => !CURRENT_STATUSES.has(r.sourceType)).length;
    const localPersonsWithoutCurrentCode = localPersonsWithRecords - localPersonsWithCurrentCode;

    const apiMetrics = identityMetrics(records);
    const apiByStatus = countByStatus(records);
    const apiByDocType = countByDocType(records);

    const personsTotal = persons.length;

    const statusComparison: Record<string, { sie: number; afiliaciones: number; diferencia: number }> = {};
    for (const status of ["A", "E", "T", "V", "H", "F", "R", "X", "U"]) {
      const sie = apiByStatus[status] ?? 0;
      const afiliaciones = localByStatus[status] ?? 0;
      statusComparison[`${status} (${STATUS_NAMES[status]})`] = { sie, afiliaciones, diferencia: sie - afiliaciones };
    }

    const reconciliation = {
      generatedAt: new Date().toISOString(),
      source: { apiBase: PROD_BASE_URL, environment: "PRODUCCION", endpoint: "POST /ventas/asociados/lista" },
      local: { host: (() => { try { return new URL(process.env.DATABASE_URL ?? "").hostname; } catch { return "unknown"; } })(), database: (() => { try { return decodeURIComponent(new URL(process.env.DATABASE_URL ?? "").pathname.replace(/^\//, "")); } catch { return "unknown"; } })() },
      indicators: {
        totalInstitutionalRecords: { sie: records.length, afiliaciones: localRecords.length, diferencia: records.length - localRecords.length },
        uniqueCodes: { sie: uniqueCodes, afiliaciones: localUniqueCodes, diferencia: uniqueCodes - localUniqueCodes },
        uniqueDocuments: { sie: apiMetrics.uniqueDocuments, afiliaciones: localUniqueDocuments, diferencia: apiMetrics.uniqueDocuments - localUniqueDocuments },
        personsWithCurrentCode: { sie: apiMetrics.personsWithVigente, afiliaciones: localPersonsWithCurrentCode, diferencia: apiMetrics.personsWithVigente - localPersonsWithCurrentCode },
        historicalCodes: { sie: apiMetrics.historicalCodes, afiliaciones: localHistoricalCodes, diferencia: apiMetrics.historicalCodes - localHistoricalCodes },
        personsWithMultipleCodes: { sie: apiMetrics.personsWithMultipleCodes, afiliaciones: localPersonsWithMultipleCodes, diferencia: apiMetrics.personsWithMultipleCodes - localPersonsWithMultipleCodes },
        personsWithoutCurrentCode: { sie: apiMetrics.personsWithoutVigente, afiliaciones: localPersonsWithoutCurrentCode, diferencia: apiMetrics.personsWithoutVigente - localPersonsWithoutCurrentCode },
      },
      statusDistribution: statusComparison,
      documentTypeDistribution: Object.fromEntries(["0", "1", "4", "6", "7", "A"].map((t) => [`${t} (${DOC_TYPE_NAMES[t]})`, apiByDocType[t] ?? 0])),
      multiCodeDistribution: apiMetrics.multiCodeDistribution,
      multipleCurrentIdentities: apiMetrics.multipleCurrentIdentities,
      context: {
        totalPersonsLocal: personsTotal,
        note: "persons incluye postulantes y otras identidades; no se compara contra el total de asociados institucionales.",
      },
    };

    const summary = {
      phase: "SIE-ASSOCIATE-FULL-MIGRATION-V2-01",
      readOnly: true,
      generatedAt: new Date().toISOString(),
      api: { base: PROD_BASE_URL, environment: "PRODUCCION" },
      extraction: {
        passes: universeChanged ? 2 : 1,
        declaredTotal: integrity.declaredTotal,
        receivedTotal: integrity.receivedTotal,
        uniqueCodes,
        uniqueDocuments: apiMetrics.uniqueDocuments,
        pages: firstPass.pages,
      },
      integrity: {
        missingPages: integrity.missingPages,
        totalRegistrosChanges: integrity.totalRegistrosChanges,
        totalPaginasChanges: integrity.totalPaginasChanges,
        incompletePages: integrity.incompletePages,
        duplicateCodes: integrity.duplicateCodes.length,
        codeWithMultipleIdentities: integrity.codeWithMultipleIdentities.length,
        invalidDocuments: integrity.invalidDocuments,
        unknownDocumentTypes: integrity.unknownDocumentTypes,
        unknownStatuses: integrity.unknownStatuses,
        missingVigenteField: integrity.missingVigenteField,
        recordsWithoutDocument: integrity.recordsWithoutDocument,
        secondPassConsistent: secondPass ? secondPass.records.length === firstPass.records.length && new Set(secondPass.records.map((r) => r.code)).size === new Set(firstPass.records.map((r) => r.code)).size : null,
      },
      multipleCurrentIdentities: apiMetrics.multipleCurrentIdentities,
      dictamen: null as string | null,
    };

    const manifestSummary = {
      phase: "SIE-ASSOCIATE-FULL-MIGRATION-V2-01",
      generatedAt: new Date().toISOString(),
      categories: MANIFEST_CATEGORIES,
      counts: manifest.counts,
      total: Object.values(manifest.counts).reduce((a, b) => a + b, 0),
      samples: manifest.samples,
    };

    // Determina el dictamen.
    const integrityClean =
      integrity.missingPages.length === 0 &&
      integrity.totalRegistrosChanges.length === 0 &&
      integrity.totalPaginasChanges.length === 0 &&
      integrity.incompletePages.length === 0 &&
      integrity.duplicateCodes.length === 0 &&
      integrity.codeWithMultipleIdentities.length === 0 &&
      integrity.unknownStatuses.length === 0 &&
      integrity.receivedTotal === integrity.declaredTotal &&
      integrity.missingVigenteField === 0;
    const secondPassOk = !universeChanged || (secondPass && secondPass.records.length === firstPass.records.length);

    let dictamen: "FULL-MIGRATION-V2-01-READY" | "FULL-MIGRATION-V2-01-PARTIAL" | "FULL-MIGRATION-V2-01-BLOCKED" = "FULL-MIGRATION-V2-01-PARTIAL";
    if (integrityClean && secondPassOk && integrity.receivedTotal > 0) dictamen = "FULL-MIGRATION-V2-01-READY";
    else if (integrity.receivedTotal === 0) dictamen = "FULL-MIGRATION-V2-01-BLOCKED";
    else dictamen = "FULL-MIGRATION-V2-01-PARTIAL";

    summary.dictamen = dictamen;

    writeFileSync(join(REPORT_DIR, "summary.json"), JSON.stringify(summary, null, 2), "utf8");
    writeFileSync(join(REPORT_DIR, "reconciliation.json"), JSON.stringify(reconciliation, null, 2), "utf8");
    writeFileSync(join(REPORT_DIR, "manifest-summary.json"), JSON.stringify(manifestSummary, null, 2), "utf8");

    // Evidencia reproducible sin PII: universo hasheado por código.
    const universeLines = records.map((r) => JSON.stringify({ code: r.code, docType: r.documentType, docHash: sha(docKey(r.documentType, normalizeDocument(r.documentNumber))), tipo: r.tipo, vigente: r.vigente }));
    writeFileSync(join(REPORT_DIR, "universe-hashed.jsonl"), universeLines.join("\n") + "\n", "utf8");
    writeFileSync(join(REPORT_DIR, "integrity.json"), JSON.stringify({ generatedAt: new Date().toISOString(), firstPass: firstIntegrity, secondPass: secondIntegrity }, null, 2), "utf8");

    console.log(JSON.stringify({ status: "AUDIT_OK", dictamen, records: records.length, uniqueCodes, uniqueDocuments: apiMetrics.uniqueDocuments, manifest: manifest.counts, integrity: { missingPages: integrity.missingPages.length, totalRegistrosChanges: integrity.totalRegistrosChanges.length, duplicateCodes: integrity.duplicateCodes.length, invalidDocuments: integrity.invalidDocuments, unknownStatuses: integrity.unknownStatuses.length } }, null, 2));
  };

  run()
    .catch((error) => {
      console.error(JSON.stringify({ status: "AUDIT_FAILED", message: error instanceof Error ? error.message : String(error) }));
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}

main();
