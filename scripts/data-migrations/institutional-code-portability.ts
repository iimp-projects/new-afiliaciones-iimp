import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import { mapSieDocumentType } from "../../modules/afiliaciones/associates-integration/Mappers/SieAssociateListMapper";
import { isValidInstitutionalCode, SPECIAL_INSTITUTIONAL_CODES } from "../../modules/shared/Utils/institutionalCode";

export const PACKAGE_FORMAT = "institutional-codes";
export const PACKAGE_VERSION = 1;
export const REQUIRED_SCHEMA_VERSION = "20261203170000_add_institutional_code_generator";
export const EXPORTER_VERSION = "1.0.0";

export type ExportRecord = {
  institutionalCode: string;
  documentType: string | null;
  documentNumber: string | null;
  epeCod: string | null;
  organizationCode: string | null;
  origin: string;
  provider: string;
  sourceType: string;
  sourceDescription: string | null;
  linkStatus: string;
  classification: "EXPORTABLE" | "HISTORICAL_RECORD";
  incorporationKey: string | null;
  sourceEvidence: string;
  createdAt: string | null;
  lastSyncedAt: string | null;
  assignedAt?: string | null;
};

export type ExportException = {
  institutionalCode: string;
  documentType: string | null;
  documentNumber: string | null;
  linkStatus: string | null;
  sourceType: string | null;
  origin: string | null;
  reason: string;
  detail: string;
};

export type PackagePayload = {
  format: string;
  version: number;
  packageId: string;
  generatedAt: string;
  sourceEnvironment: string;
  sourceInstitutional: string;
  apiExtractionDate: string | null;
  requiredSchemaVersion: string;
  exporterVersion: string;
  records: ExportRecord[];
  exceptions: ExportException[];
};

export type PackageManifest = {
  format: string;
  version: number;
  packageId: string;
  generatedAt: string;
  sourceEnvironment: string;
  sourceInstitutional: string;
  apiExtractionDate: string | null;
  totalRecords: number;
  totalApplicable: number;
  totalExceptions: number;
  maxCode: string | null;
  checksum: string;
  requiredSchemaVersion: string;
  exporterVersion: string;
};

export type InstitutionalPackage = {
  manifest: PackageManifest;
  payload: PackagePayload;
};

export type ImportClassification =
  | "MATCHED"
  | "MISSING_INSTITUTIONAL_CODE"
  | "MISSING_ASSOCIATE_RECORD"
  | "SAFE_REPAIR"
  | "IDENTITY_CONFLICT"
  | "PERSON_NOT_FOUND"
  | "AMBIGUOUS_DOCUMENT"
  | "UNSUPPORTED_DOCUMENT"
  | "HISTORICAL_RECORD"
  | "SPECIAL_CODE"
  | "REVIEW_REQUIRED";

export type ImportDecision = {
  classification: ImportClassification;
  code: string;
  personId: number | null;
  existingRecordId: number | null;
  safeToApply: boolean;
  reason: string;
  record: ExportRecord;
};

export type ImportPlan = {
  decisions: ImportDecision[];
  counts: Record<string, number>;
  applicable: number;
  exceptions: number;
  safeToApply: number;
};

export type ImportApplyResult = {
  attempted: number;
  created: number;
  linked: number;
  repaired: number;
  skipped: number;
  failed: number;
  errors: Array<{ code: string; message: string }>;
};

export type ImportAuthorization = {
  version: 1;
  authorizationId: string;
  environment: string;
  awsAccountId: string;
  instanceId: string;
  hostname: string;
  database: string;
  packageId: string;
  payloadChecksum: string;
  fileSha256: string;
  planHash: string;
  previewRunId: string;
  actorUserId: number;
  approvedBy: string;
  approvedAt: string;
  expiresAt: string;
  signature: string;
};

export type ImportAuthorizationExpectation = {
  environment: string;
  awsAccountId: string;
  instanceId: string;
  hostname: string;
  database: string;
  packageId: string;
  payloadChecksum: string;
  fileSha256: string;
  planHash: string;
  actorUserId: number;
};

export function importPlanHash(plan: ImportPlan): string {
  const decisions = plan.decisions
    .map((decision) => ({
      code: decision.code,
      classification: decision.classification,
      personId: decision.personId,
      existingRecordId: decision.existingRecordId,
      safeToApply: decision.safeToApply,
    }))
    .sort((left, right) => left.code.localeCompare(right.code) || left.classification.localeCompare(right.classification));
  return sha256(stableStringify(decisions));
}

export function authorizationPayload(auth: Omit<ImportAuthorization, "signature">): string {
  return stableStringify(auth);
}

export function signImportAuthorization(
  auth: Omit<ImportAuthorization, "signature">,
  secret: string,
): string {
  return createHmac("sha256", secret).update(authorizationPayload(auth)).digest("hex");
}

export function verifyImportAuthorization(
  auth: ImportAuthorization,
  expected: ImportAuthorizationExpectation,
  secret: string,
  now: Date = new Date(),
): ImportAuthorization {
  const fail = (message: string): never => {
    throw new Error(`REFUSE_AUTHORIZATION: ${message}`);
  };
  if (!auth || auth.version !== 1) fail("versión no soportada");
  if (auth.environment !== expected.environment) fail("ambiente distinto");
  if (auth.awsAccountId !== expected.awsAccountId) fail("cuenta AWS distinta");
  if (auth.instanceId !== expected.instanceId) fail("instancia distinta");
  if (auth.hostname !== expected.hostname) fail("hostname distinto");
  if (auth.database !== expected.database) fail("base de datos distinta");
  if (auth.packageId !== expected.packageId) fail("packageId distinto");
  if (auth.payloadChecksum !== expected.payloadChecksum) fail("checksum de payload distinto");
  if (auth.fileSha256 !== expected.fileSha256) fail("SHA-256 de archivo distinto");
  if (auth.planHash !== expected.planHash) fail("PREVIEW/plan distinto o desactualizado");
  if (auth.actorUserId !== expected.actorUserId) fail("actor distinto");
  if (!auth.previewRunId) fail("falta PREVIEW aprobado");
  if (!auth.approvedBy) fail("falta aprobador");
  if (!auth.authorizationId) fail("falta authorizationId");
  const approvedAt = new Date(auth.approvedAt);
  const expiresAt = new Date(auth.expiresAt);
  if (!Number.isFinite(approvedAt.getTime()) || !Number.isFinite(expiresAt.getTime())) fail("fechas inválidas");
  if (approvedAt.getTime() > now.getTime()) fail("autorización aún no vigente");
  if (expiresAt.getTime() <= now.getTime()) fail("autorización expirada");
  const { signature, ...payload } = auth;
  const expectedSignature = createHmac("sha256", secret).update(stableStringify(payload)).digest("hex");
  if (
    signature.length !== expectedSignature.length ||
    !timingSafeEqual(Buffer.from(signature, "utf8"), Buffer.from(expectedSignature, "utf8"))
  ) {
    fail("firma HMAC inválida");
  }
  return auth;
}

type PersonRow = { id: number; documentType: string; documentNumber: string };
type ExistingRecord = {
  id: number;
  externalCode: string;
  personId: number | null;
  linkStatus: string;
  sourceType: string;
  categoryId: number | null;
};

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`);
  return `{${entries.join(",")}}`;
}

export function packageChecksum(payload: PackagePayload): string {
  return sha256(stableStringify(payload));
}

function normalizeDoc(value: string | null | undefined): string {
  return String(value ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function docKey(documentType: string | null | undefined, documentNumber: string | null | undefined): string {
  return `${String(documentType ?? "").toUpperCase()}|${normalizeDoc(documentNumber)}`;
}

function appDocType(sourceDocumentType: string | null | undefined): string | null {
  const text = String(sourceDocumentType ?? "").trim().toUpperCase();
  if (["DNI", "CE", "PASSPORT"].includes(text)) return text;
  return mapSieDocumentType(text) ?? null;
}

function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

export function buildExportPackage(input: {
  records: Array<{
    externalCode: string;
    sourceDocumentType: string | null;
    documentNumber: string | null;
    personId: number | null;
    sourceType: string;
    sourceDescription: string | null;
    linkStatus: string;
    origin: string;
    provider: string;
    incorporationKey: string | null;
    organizationCode: string | null;
    createdAt: Date;
    lastSyncedAt: Date | null;
    assignedAt?: Date | null;
  }>;
  persons: PersonRow[];
  epeMap?: Record<string, { epe: string }>;
  sourceEnvironment?: string;
  apiExtractionDate?: string | null;
}): InstitutionalPackage {
  const personById = new Map(input.persons.map((person) => [person.id, person]));
  const personsByDoc = new Map<string, PersonRow[]>();
  for (const person of input.persons) {
    const key = docKey(person.documentType, person.documentNumber);
    const list = personsByDoc.get(key) ?? [];
    list.push(person);
    personsByDoc.set(key, list);
  }

  const records: ExportRecord[] = [];
  const exceptions: ExportException[] = [];
  let maxCode: string | null = null;

  for (const record of input.records) {
    const code = record.externalCode.trim();
    const person = record.personId != null ? personById.get(record.personId) ?? null : null;
    const sourceDocType = appDocType(record.sourceDocumentType ?? person?.documentType ?? null);
    const documentNumber = record.documentNumber ?? person?.documentNumber ?? null;
    const documentType = sourceDocType;
    const base = {
      institutionalCode: code,
      documentType,
      documentNumber,
      linkStatus: record.linkStatus,
      sourceType: record.sourceType,
      origin: record.origin,
    };

    if (SPECIAL_INSTITUTIONAL_CODES.has(code) || !isValidInstitutionalCode(code)) {
      exceptions.push({ ...base, reason: "SPECIAL_CODE", detail: "Código especial o fuera del formato institucional de 5 dígitos." });
      continue;
    }
    if (!documentType) {
      exceptions.push({ ...base, reason: "UNSUPPORTED_DOCUMENT", detail: "Tipo de documento no soportado por Afiliaciones." });
      continue;
    }
    if (!documentNumber) {
      exceptions.push({ ...base, reason: "MISSING_DOCUMENT", detail: "Registro sin documento verificable." });
      continue;
    }
    if (record.linkStatus === "UNLINKED") {
      exceptions.push({ ...base, reason: "UNLINKED_RECORD", detail: "Registro sin persona local verificable." });
      continue;
    }
    const sameDocPersons = personsByDoc.get(docKey(documentType, documentNumber)) ?? [];
    if (sameDocPersons.length > 1) {
      exceptions.push({ ...base, reason: "AMBIGUOUS_DOCUMENT", detail: `${sameDocPersons.length} personas locales comparten el documento.` });
      continue;
    }

    if (isValidInstitutionalCode(code)) {
      if (maxCode == null || Number(code) > Number(maxCode)) maxCode = code;
    }
    records.push({
      institutionalCode: code,
      documentType,
      documentNumber,
      epeCod: input.epeMap?.[code]?.epe ?? null,
      organizationCode: record.organizationCode ?? "001",
      origin: record.origin,
      provider: record.provider,
      sourceType: record.sourceType,
      sourceDescription: record.sourceDescription,
      linkStatus: record.linkStatus,
      classification: ["A", "E"].includes(record.sourceType) ? "EXPORTABLE" : "HISTORICAL_RECORD",
      incorporationKey: record.incorporationKey,
      sourceEvidence: "LOCAL_SIE_RECONCILED",
      createdAt: iso(record.createdAt),
      lastSyncedAt: iso(record.lastSyncedAt),
      assignedAt: iso(record.assignedAt ?? null),
    });
  }

  const payload: PackagePayload = {
    format: PACKAGE_FORMAT,
    version: PACKAGE_VERSION,
    packageId: randomUUID(),
    generatedAt: new Date().toISOString(),
    sourceEnvironment: input.sourceEnvironment ?? "LOCAL",
    sourceInstitutional: "SIE API QA snapshot + conciliación LOCAL",
    apiExtractionDate: input.apiExtractionDate ?? null,
    requiredSchemaVersion: REQUIRED_SCHEMA_VERSION,
    exporterVersion: EXPORTER_VERSION,
    records,
    exceptions,
  };
  const manifest: PackageManifest = {
    format: payload.format,
    version: payload.version,
    packageId: payload.packageId,
    generatedAt: payload.generatedAt,
    sourceEnvironment: payload.sourceEnvironment,
    sourceInstitutional: payload.sourceInstitutional,
    apiExtractionDate: payload.apiExtractionDate,
    totalRecords: records.length + exceptions.length,
    totalApplicable: records.length,
    totalExceptions: exceptions.length,
    maxCode,
    checksum: packageChecksum(payload),
    requiredSchemaVersion: payload.requiredSchemaVersion,
    exporterVersion: payload.exporterVersion,
  };
  return { manifest, payload };
}

export function writePackage(pkg: InstitutionalPackage, outPath: string): { packagePath: string; manifestPath: string } {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(pkg, null, 2));
  const manifestPath = `${outPath}.manifest.json`;
  fs.writeFileSync(manifestPath, JSON.stringify(pkg.manifest, null, 2));
  return { packagePath: outPath, manifestPath };
}

export function verifyPackage(pkg: unknown): InstitutionalPackage {
  if (!pkg || typeof pkg !== "object") throw new Error("Paquete inválido.");
  const candidate = pkg as InstitutionalPackage;
  if (!candidate.payload || !candidate.manifest) throw new Error("Paquete sin payload o manifest.");
  if (candidate.payload.format !== PACKAGE_FORMAT) throw new Error("Formato de paquete incompatible.");
  if (candidate.payload.version !== PACKAGE_VERSION) throw new Error(`Versión de paquete no soportada: ${candidate.payload.version}.`);
  if (candidate.payload.requiredSchemaVersion !== REQUIRED_SCHEMA_VERSION) {
    throw new Error(`Esquema requerido no compatible: ${candidate.payload.requiredSchemaVersion}.`);
  }
  const checksum = packageChecksum(candidate.payload);
  if (checksum !== candidate.manifest.checksum) throw new Error("Checksum del paquete no coincide.");
  return candidate;
}

export function readPackage(filePath: string): InstitutionalPackage {
  return verifyPackage(JSON.parse(fs.readFileSync(filePath, "utf8")));
}

export async function loadImportContext(db: PrismaClient) {
  const [persons, links, categories] = await Promise.all([
    db.person.findMany({ where: { deletedAt: null }, select: { id: true, documentType: true, documentNumber: true } }),
    db.siePersonLink.findMany({ select: { epeCod: true, personId: true } }),
    db.membershipCategory.findMany({ select: { id: true, code: true } }),
  ]);
  const personById = new Map(persons.map((person) => [person.id, person]));
  const personsByDoc = new Map<string, PersonRow[]>();
  for (const person of persons) {
    const key = docKey(person.documentType, person.documentNumber);
    const list = personsByDoc.get(key) ?? [];
    list.push(person);
    personsByDoc.set(key, list);
  }
  return {
    persons,
    personById,
    personsByDoc,
    epePerson: new Map(links.map((link) => [link.epeCod, link.personId])),
    categoryByCode: new Map(categories.map((category) => [category.code, category.id])),
  };
}

function resolvePerson(
  record: ExportRecord,
  context: Awaited<ReturnType<typeof loadImportContext>>,
): { person: PersonRow | null; ambiguous: boolean; unsupported: boolean } {
  if (record.epeCod) {
    const personId = context.epePerson.get(record.epeCod);
    const linked = personId != null ? context.personById.get(personId) ?? null : null;
    if (linked) return { person: linked, ambiguous: false, unsupported: false };
  }
  const appType = appDocType(record.documentType);
  if (!appType) return { person: null, ambiguous: false, unsupported: true };
  const candidates = context.personsByDoc.get(docKey(appType, record.documentNumber)) ?? [];
  return { person: candidates.length === 1 ? candidates[0] : null, ambiguous: candidates.length > 1, unsupported: false };
}

export async function planImport(
  db: PrismaClient,
  payload: PackagePayload,
): Promise<ImportPlan> {
  const context = await loadImportContext(db);
  const codes = payload.records.map((record) => record.institutionalCode);
  const existingRecords = codes.length
    ? await db.sieAssociateRecord.findMany({
        where: { externalCode: { in: codes } },
        select: { id: true, externalCode: true, personId: true, linkStatus: true, sourceType: true, categoryId: true },
      })
    : [];
  const existingByCode = new Map(existingRecords.map((record) => [record.externalCode, record]));
  const recordCountByPerson = new Map<number, number>();
  if (context.persons.length) {
    const counts = await db.sieAssociateRecord.groupBy({
      by: ["personId"],
      where: { personId: { in: context.persons.map((person) => person.id) }, linkStatus: "LINKED" },
      _count: { _all: true },
    });
    for (const row of counts) {
      if (row.personId != null) recordCountByPerson.set(row.personId, row._count._all);
    }
  }

  const decisions: ImportDecision[] = [];
  for (const record of payload.records) {
    const code = record.institutionalCode.trim();
    if (!isValidInstitutionalCode(code)) {
      decisions.push({ classification: "SPECIAL_CODE", code, personId: null, existingRecordId: null, safeToApply: false, reason: "Código especial o inválido.", record });
      continue;
    }
    const resolved = resolvePerson(record, context);
    if (resolved.unsupported) {
      decisions.push({ classification: "UNSUPPORTED_DOCUMENT", code, personId: null, existingRecordId: null, safeToApply: false, reason: "Documento no soportado.", record });
      continue;
    }
    if (resolved.ambiguous) {
      decisions.push({ classification: "AMBIGUOUS_DOCUMENT", code, personId: null, existingRecordId: null, safeToApply: false, reason: "Más de una persona destino con el documento.", record });
      continue;
    }
    const person = resolved.person;
    if (!person) {
      decisions.push({ classification: "PERSON_NOT_FOUND", code, personId: null, existingRecordId: null, safeToApply: false, reason: "Persona no encontrada en el destino.", record });
      continue;
    }
    const existing = existingByCode.get(code) ?? null;
    if (existing) {
      if (existing.personId != null && existing.personId !== person.id) {
        decisions.push({ classification: "IDENTITY_CONFLICT", code, personId: person.id, existingRecordId: existing.id, safeToApply: false, reason: "El código ya pertenece a otra persona destino.", record });
        continue;
      }
      if (existing.linkStatus === "LINKED" && existing.personId === person.id) {
        decisions.push({ classification: "MATCHED", code, personId: person.id, existingRecordId: existing.id, safeToApply: false, reason: "Código ya conciliado.", record });
        continue;
      }
      if (["CONFLICT", "UNLINKED"].includes(existing.linkStatus)) {
        decisions.push({ classification: "SAFE_REPAIR", code, personId: person.id, existingRecordId: existing.id, safeToApply: true, reason: "Documento único verificado; se repara el vínculo.", record });
        continue;
      }
      decisions.push({ classification: "REVIEW_REQUIRED", code, personId: person.id, existingRecordId: existing.id, safeToApply: false, reason: "Estado destino no reparable automáticamente.", record });
      continue;
    }
    const isHistorical = record.classification === "HISTORICAL_RECORD";
    const hasRecords = (recordCountByPerson.get(person.id) ?? 0) > 0;
    decisions.push({
      classification: isHistorical ? "HISTORICAL_RECORD" : hasRecords ? "MISSING_ASSOCIATE_RECORD" : "MISSING_INSTITUTIONAL_CODE",
      code,
      personId: person.id,
      existingRecordId: null,
      safeToApply: true,
      reason: isHistorical ? "Incorporación histórica; se conserva." : "Registro institucional faltante.",
      record,
    });
  }

  for (const exception of payload.exceptions) {
    const classification: ImportClassification =
      exception.reason === "SPECIAL_CODE" ? "SPECIAL_CODE" :
      exception.reason === "AMBIGUOUS_DOCUMENT" ? "AMBIGUOUS_DOCUMENT" :
      exception.reason === "UNSUPPORTED_DOCUMENT" ? "UNSUPPORTED_DOCUMENT" :
      "REVIEW_REQUIRED";
    decisions.push({ classification, code: exception.institutionalCode, personId: null, existingRecordId: null, safeToApply: false, reason: exception.detail, record: null as unknown as ExportRecord });
  }

  const counts: Record<string, number> = {};
  for (const decision of decisions) counts[decision.classification] = (counts[decision.classification] ?? 0) + 1;
  return {
    decisions,
    counts,
    applicable: payload.records.length,
    exceptions: payload.exceptions.length,
    safeToApply: decisions.filter((decision) => decision.safeToApply).length,
  };
}

export async function applyImport(
  db: PrismaClient,
  plan: ImportPlan,
  options: {
    packageId: string;
    checksum: string;
    environment: string;
    actorUserId: number;
    runId: string;
    batchSize?: number;
    onProgress?: (processed: number, total: number) => void;
  },
): Promise<ImportApplyResult> {
  const result: ImportApplyResult = { attempted: 0, created: 0, linked: 0, repaired: 0, skipped: 0, failed: 0, errors: [] };
  const categories = await db.membershipCategory.findMany({ select: { id: true, code: true } });
  const categoryByCode = new Map(categories.map((category) => [category.code, category.id]));
  const safe = plan.decisions.filter((decision) => decision.safeToApply && decision.record);
  const batchSize = options.batchSize ?? 25;

  for (let index = 0; index < safe.length; index += 1) {
    const decision = safe[index];
    result.attempted += 1;
    let action: "SKIPPED" | "LINKED" | "CREATED" | null = null;
    try {
      await db.$transaction(async (tx) => {
        const current = await tx.sieAssociateRecord.findUnique({
          where: { externalCode: decision.code },
        });
        const categoryId = categoryByCode.get(decision.record.sourceType) ?? null;
        const assignedAt = decision.record.assignedAt ? new Date(decision.record.assignedAt) : null;
        const lastSyncedAt = decision.record.lastSyncedAt ? new Date(decision.record.lastSyncedAt) : null;
        if (assignedAt && Number.isNaN(assignedAt.getTime())) throw new Error("ASSIGNED_AT_INVALID");
        if (lastSyncedAt && Number.isNaN(lastSyncedAt.getTime())) throw new Error("LAST_SYNCED_AT_INVALID");
        if (current) {
          if (current.personId != null && current.personId !== decision.personId) throw new Error("IDENTITY_CONFLICT");
          if (current.linkStatus === "LINKED" && current.personId === decision.personId) {
            action = "SKIPPED";
            return;
          }
          const updated = await tx.sieAssociateRecord.update({
            where: { id: current.id },
            data: {
              personId: decision.personId,
              linkStatus: "LINKED",
              categoryId: current.categoryId ?? categoryId,
            },
          });
          await tx.auditLog.create({
            data: {
              traceId: options.runId,
              userId: options.actorUserId,
              action: "INSTITUTIONAL_CODE_IMPORT_LINK",
              entity: "SieAssociateRecord",
              entityId: decision.code,
              oldValues: { personId: current.personId, linkStatus: current.linkStatus },
              newValues: {
                personId: updated.personId,
                linkStatus: updated.linkStatus,
                packageId: options.packageId,
                checksum: options.checksum,
                environment: options.environment,
              },
            },
          });
          action = "LINKED";
          return;
        }
        const created = await tx.sieAssociateRecord.create({
          data: {
            provider: decision.record.provider,
            externalCode: decision.code,
            sourceDocumentType: decision.record.documentType,
            documentNumber: decision.record.documentNumber,
            sourceType: decision.record.sourceType,
            sourceDescription: decision.record.sourceDescription,
            personId: decision.personId,
            categoryId,
            linkStatus: "LINKED",
            origin: decision.record.origin as "SIE_MIGRATED" | "AFILIACIONES_GENERATED",
            incorporationKey: decision.record.incorporationKey ?? null,
            organizationCode: decision.record.organizationCode ?? "001",
            assignedAt,
            assignedBy: null,
            sequenceId: null,
            lastSyncedAt,
          },
        });
        await tx.auditLog.create({
          data: {
            traceId: options.runId,
            userId: options.actorUserId,
            action: "INSTITUTIONAL_CODE_IMPORT_CREATE",
            entity: "SieAssociateRecord",
            entityId: decision.code,
            newValues: {
              id: created.id,
              personId: created.personId,
              linkStatus: created.linkStatus,
              packageId: options.packageId,
              checksum: options.checksum,
              environment: options.environment,
            },
          },
        });
        action = "CREATED";
      });
      if (action === "LINKED") result.repaired += 1;
      else if (action === "CREATED") result.created += 1;
      else if (action === "SKIPPED") result.skipped += 1;
    } catch (error) {
      result.failed += 1;
      result.errors.push({ code: decision.code, message: error instanceof Error ? error.message : String(error) });
    }
    if ((index + 1) % batchSize === 0 || index === safe.length - 1) {
      options.onProgress?.(index + 1, safe.length);
    }
  }
  return result;
}

export function writeReport(dir: string, name: string, data: unknown): string {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
  return file;
}



