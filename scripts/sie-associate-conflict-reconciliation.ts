import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { PrismaClient, SieLinkStatus } from "@prisma/client";
import { AssociatesApiClient } from "../modules/afiliaciones/associates-integration/Clients/AssociatesApiClient";
import { AssociatesApiError } from "../modules/afiliaciones/associates-integration/Clients/AssociatesApiError";
import { getAssociatesApiConfig } from "../modules/afiliaciones/associates-integration/Config/AssociatesApiConfig";
import { mapSieDocumentType } from "../modules/afiliaciones/associates-integration/Mappers/SieAssociateListMapper";
import { maskDocument } from "../modules/afiliaciones/associates-integration/Services/SieActiveCodeSyncService";
import type { SanitizedSieAssociate } from "../modules/afiliaciones/associates-integration/Models/SieAssociateList";
import { assertExecutionTarget } from "./sie-execution-guard";

const PAGE_SIZE = 500;
const MAX_PAGES = 100;
const REQUEST_GAP_MS = 1_200;
const REPORT_DIR = path.join(process.cwd(), "reports", "sie-associate-conflict-reconciliation");
const EPE_MAP_PATH = path.join(REPORT_DIR, "epe-map.json");

type Mode = "preview" | "apply";

type PersonRow = {
  id: number;
  documentType: string;
  documentNumber: string;
  firstName: string;
  paternalLastName: string;
  maternalLastName: string | null;
  contacts: Array<{ email: string | null; phoneNumber: string | null }>;
  addresses: Array<{ street: string | null }>;
};

type ConflictRow = {
  id: number;
  externalCode: string;
  sourceDocumentType: string | null;
  documentNumber: string | null;
  sourceType: string;
  personId: number | null;
  person: PersonRow | null;
};

type DecisionKind =
  | "SAFE_REPAIR"
  | "SAFE_LINK"
  | "ALREADY_RESOLVED"
  | "MULTIPLE_LOCAL_PERSONS"
  | "DOCUMENT_MISMATCH"
  | "EPECOD_CONFLICT"
  | "MULTIPLE_INCORPORATIONS"
  | "MANUAL_REVIEW_REQUIRED"
  | "UNSUPPORTED_DOCUMENT"
  | "SPECIAL_CODE";

type Decision = {
  kind: DecisionKind;
  code: string;
  currentPersonId: number | null;
  newPersonId: number | null;
  epeCod: string | null;
  reasons: string[];
  conflictReasons: string[];
  statusDifference: boolean;
  multipleIncorporations: boolean;
  safeToApply: boolean;
  detail: string;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function norm(value: string | null | undefined): string {
  if (!value) return "";
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

function normDoc(value: string | null | undefined): string {
  return String(value ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function normPhone(value: string | null | undefined): string {
  return String(value ?? "").replace(/\D/g, "");
}

function maskedBaseUrl(baseUrl: string): string {
  try {
    const url = new URL(baseUrl);
    return `${url.protocol}//${url.hostname}${url.port ? `:${url.port}` : ""}`;
  } catch {
    return "(invalid)";
  }
}

function databaseTarget(): { host: string; database: string } {
  try {
    const url = new URL(process.env.DATABASE_URL ?? "");
    return { host: url.hostname, database: decodeURIComponent(url.pathname.replace(/^\//, "")) };
  } catch {
    return { host: "(invalid)", database: "(invalid)" };
  }
}

function docKey(documentType: string | null | undefined, documentNumber: string | null | undefined): string {
  return `${String(documentType ?? "").toUpperCase()}|${normDoc(documentNumber)}`;
}

function sieDocType(documentType: string | null | undefined): string {
  const mapped = mapSieDocumentType(String(documentType ?? ""));
  return mapped ?? "";
}

async function withRateLimit<T>(operation: () => Promise<T>): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 7; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (!(error instanceof AssociatesApiError) || error.httpStatus !== 429) throw error;
      const waitMs = error.retryAfterMs ?? Math.min(60_000, 2_000 * 2 ** attempt);
      console.warn(`SIE API 429; reintentando en ${waitMs} ms (intento ${attempt + 1}/7).`);
      await sleep(waitMs);
    }
  }
  throw lastError instanceof Error ? lastError : new Error("SIE API rate limit persistente.");
}

async function fetchAllAssociates(client: AssociatesApiClient): Promise<{ records: SanitizedSieAssociate[]; pages: number }> {
  const first = await withRateLimit(() => client.listAssociates({ pagina: 1, tamanioPagina: PAGE_SIZE }));
  if (first.totalPaginas > MAX_PAGES) {
    throw new Error(`La API declara ${first.totalPaginas} páginas; supera el máximo de seguridad ${MAX_PAGES}.`);
  }
  const records = [...first.associates];
  let pages = 1;
  for (let page = 2; page <= first.totalPaginas; page += 1) {
    await sleep(REQUEST_GAP_MS);
    const next = await withRateLimit(() => client.listAssociates({ pagina: page, tamanioPagina: PAGE_SIZE }));
    records.push(...next.associates);
    pages += 1;
    if (pages % 5 === 0) console.log(`SIE API: ${pages}/${first.totalPaginas} páginas, ${records.length} registros.`);
  }
  return { records, pages };
}

function compareConflictFields(api: SanitizedSieAssociate, person: PersonRow): string[] {
  const reasons: string[] = [];
  if (api.nombres && person.firstName && norm(api.nombres) !== norm(person.firstName)) reasons.push("NAME");
  if (api.apellidoPaterno && person.paternalLastName && norm(api.apellidoPaterno) !== norm(person.paternalLastName)) reasons.push("NAME");
  if (api.apellidoMaterno && person.maternalLastName && norm(api.apellidoMaterno) !== norm(person.maternalLastName)) reasons.push("NAME");

  const emails = person.contacts.map((contact) => norm(contact.email)).filter(Boolean);
  if (api.correo && emails.length > 0 && !emails.includes(norm(api.correo))) reasons.push("EMAIL");
  const phones = person.contacts.map((contact) => normPhone(contact.phoneNumber)).filter(Boolean);
  if (api.telefono && phones.length > 0 && !phones.includes(normPhone(api.telefono))) reasons.push("PHONE");
  const streets = person.addresses.map((address) => norm(address.street)).filter(Boolean);
  if (api.direccion && streets.length > 0 && !streets.includes(norm(api.direccion))) reasons.push("ADDRESS");

  const unique = [...new Set(reasons)];
  return unique.length > 0 ? unique : ["LEGACY_DATA_DIFFERENCE"];
}

function countKinds(decisions: Decision[]): Record<string, number> {
  const kinds: DecisionKind[] = [
    "SAFE_REPAIR",
    "SAFE_LINK",
    "ALREADY_RESOLVED",
    "MULTIPLE_LOCAL_PERSONS",
    "DOCUMENT_MISMATCH",
    "EPECOD_CONFLICT",
    "MULTIPLE_INCORPORATIONS",
    "MANUAL_REVIEW_REQUIRED",
    "UNSUPPORTED_DOCUMENT",
    "SPECIAL_CODE",
  ];
  const counts: Record<string, number> = Object.fromEntries(kinds.map((kind) => [kind, 0]));
  for (const decision of decisions) counts[decision.kind] += 1;
  return counts;
}

function countReasons(decisions: Decision[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const decision of decisions) {
    for (const reason of decision.conflictReasons) counts[reason] = (counts[reason] ?? 0) + 1;
  }
  return counts;
}

async function loadMetrics(prisma: PrismaClient, apiByCode: Map<string, SanitizedSieAssociate>): Promise<Record<string, number>> {
  const rows = await prisma.sieAssociateRecord.findMany({
    where: { provider: "SIE" },
    select: { externalCode: true, sourceType: true, linkStatus: true },
  });
  const byCode = new Map(rows.map((row) => [row.externalCode, row]));
  let statusDifferences = 0;
  for (const [code, api] of apiByCode) {
    const local = byCode.get(code);
    if (local && local.sourceType !== api.sourceType) statusDifferences += 1;
  }
  const codes = rows.map((row) => row.externalCode);
  return {
    records: rows.length,
    linked: rows.filter((row) => row.linkStatus === SieLinkStatus.LINKED).length,
    conflict: rows.filter((row) => row.linkStatus === SieLinkStatus.CONFLICT).length,
    unlinked: rows.filter((row) => row.linkStatus === SieLinkStatus.UNLINKED).length,
    statusDifferences,
    special99990004: rows.filter((row) => row.externalCode === "99990004").length,
    duplicateCodes: codes.length - new Set(codes).size,
  };
}

async function applyDecision(prisma: PrismaClient, decision: Decision, runId: string): Promise<"UPDATED" | "SKIPPED"> {
  if (decision.kind !== "SAFE_REPAIR" && decision.kind !== "SAFE_LINK") return "SKIPPED";
  if (decision.newPersonId == null) return "SKIPPED";

  return prisma.$transaction(async (tx) => {
    const current = await tx.sieAssociateRecord.findUnique({
      where: { provider_externalCode: { provider: "SIE", externalCode: decision.code } },
    });
    if (!current) throw new Error("NOT_FOUND");
    if (current.linkStatus === SieLinkStatus.LINKED && current.personId === decision.newPersonId) return "SKIPPED";
    if (current.linkStatus !== SieLinkStatus.CONFLICT) throw new Error("NOT_IN_CONFLICT");
    if (decision.kind === "SAFE_REPAIR" && current.personId !== decision.currentPersonId) throw new Error("PERSON_CHANGED");
    if (decision.kind === "SAFE_LINK" && current.personId !== decision.currentPersonId) throw new Error("PERSON_CHANGED");

    const updated = await tx.sieAssociateRecord.update({
      where: { id: current.id },
      data: {
        personId: decision.newPersonId,
        linkStatus: SieLinkStatus.LINKED,
      },
    });

    await tx.auditLog.create({
      data: {
        traceId: runId,
        action: decision.kind === "SAFE_REPAIR" ? "SIE_IDENTITY_RECONCILIATION_REPAIR" : "SIE_IDENTITY_RECONCILIATION_LINK",
        entity: "SieAssociateRecord",
        entityId: decision.code,
        oldValues: {
          personId: current.personId,
          linkStatus: current.linkStatus,
        },
        newValues: {
          personId: updated.personId,
          linkStatus: updated.linkStatus,
          epeCod: decision.epeCod,
          evidence: "API_LIST_DOCUMENT_MATCH",
          conflictReasons: decision.conflictReasons,
          runId,
        },
      },
    });
    return "UPDATED";
  });
}

function toMarkdown(report: Record<string, unknown>): string {
  const r = report as {
    runId: string;
    generatedAt: string;
    mode: string;
    apiHost: string;
    apiEnvironment: string;
    database: { host: string; database: string };
    extraction: Record<string, unknown>;
    classification: Record<string, number>;
    conflictReasons: Record<string, number>;
    before: Record<string, number>;
    after: Record<string, number>;
    apply: Record<string, unknown>;
    epe: Record<string, unknown>;
    ambiguous08401: Record<string, unknown>;
    unsupported: Array<Record<string, unknown>>;
    special99990004: Record<string, unknown>;
    multiple299: Record<string, unknown>;
    generation: Record<string, unknown>;
    visualization: Record<string, unknown>;
    errors: unknown;
  };
  const lines: string[] = [];
  lines.push("# SIE-ASSOCIATE-CODE-RECONCILIATION-04");
  lines.push("");
  lines.push(`- Run: ${r.runId}`);
  lines.push(`- Fecha: ${r.generatedAt}`);
  lines.push(`- Modo: ${r.mode}`);
  lines.push(`- API: ${r.apiHost} (${r.apiEnvironment})`);
  lines.push(`- Base local: ${r.database.host}/${r.database.database}`);
  lines.push("");
  lines.push("## Extracción");
  lines.push("");
  lines.push("| Métrica | Valor |");
  lines.push("|---|---:|");
  for (const [key, value] of Object.entries(r.extraction)) lines.push(`| ${key} | ${value} |`);
  lines.push("");
  lines.push("## Clasificación de conflictos");
  lines.push("");
  lines.push("| Clasificación | Cantidad |");
  lines.push("|---|---:|");
  for (const [key, value] of Object.entries(r.classification)) lines.push(`| ${key} | ${value} |`);
  lines.push("");
  lines.push("## Motivos de conflicto");
  lines.push("");
  lines.push("| Motivo | Cantidad |");
  lines.push("|---|---:|");
  for (const [key, value] of Object.entries(r.conflictReasons)) lines.push(`| ${key} | ${value} |`);
  lines.push("");
  lines.push("## Antes / después");
  lines.push("");
  lines.push("| Indicador | Antes | Después |");
  lines.push("|---|---:|---:|");
  for (const key of Object.keys(r.before)) lines.push(`| ${key} | ${r.before[key]} | ${r.after[key]} |`);
  lines.push("");
  lines.push("## Aplicación");
  lines.push("");
  lines.push("| Métrica | Valor |");
  lines.push("|---|---:|");
  for (const [key, value] of Object.entries(r.apply)) lines.push(`| ${key} | ${value} |`);
  lines.push("");
  lines.push("## EPeCod");
  lines.push("");
  lines.push("```json");
  lines.push(JSON.stringify(r.epe, null, 2));
  lines.push("```");
  lines.push("");
  lines.push("## Caso 08401");
  lines.push("");
  lines.push("```json");
  lines.push(JSON.stringify(r.ambiguous08401, null, 2));
  lines.push("```");
  lines.push("");
  lines.push("## Documentos tipo 0/A");
  lines.push("");
  lines.push("```json");
  lines.push(JSON.stringify(r.unsupported, null, 2));
  lines.push("```");
  lines.push("");
  lines.push("## 99990004");
  lines.push("");
  lines.push("```json");
  lines.push(JSON.stringify(r.special99990004, null, 2));
  lines.push("```");
  lines.push("");
  lines.push("## Persona con 299 códigos");
  lines.push("");
  lines.push("```json");
  lines.push(JSON.stringify(r.multiple299, null, 2));
  lines.push("```");
  lines.push("");
  lines.push("## Generación alfanumérica");
  lines.push("");
  lines.push("```json");
  lines.push(JSON.stringify(r.generation, null, 2));
  lines.push("```");
  lines.push("");
  lines.push("## Visualización");
  lines.push("");
  lines.push("```json");
  lines.push(JSON.stringify(r.visualization, null, 2));
  lines.push("```");
  lines.push("");
  lines.push("## Errores");
  lines.push("");
  lines.push("```json");
  lines.push(JSON.stringify(r.errors, null, 2));
  lines.push("```");
  return lines.join("\n");
}

async function main(): Promise<void> {
  const mode: Mode = process.argv[2] === "apply" ? "apply" : "preview";
  const confirmed = process.argv[3] === "confirm" || process.argv.includes("--confirm");
  assertExecutionTarget(process.argv);
  if (mode === "apply" && !confirmed) {
    console.log(JSON.stringify({ mode, error: "El modo apply requiere confirmación explícita: apply confirm" }, null, 2));
    return;
  }

  const runId = new Date().toISOString().replace(/[:.]/g, "-");
  const generatedAt = new Date().toISOString();
  const config = getAssociatesApiConfig();
  const apiEnvironment = /pruebas|qa/i.test(config.baseUrl) ? "PRUEBAS/QA (no producción)" : "NO CLASIFICADO";
  const prisma = new PrismaClient();

  try {
    fs.mkdirSync(REPORT_DIR, { recursive: true });
    const epeMap = fs.existsSync(EPE_MAP_PATH)
      ? (JSON.parse(fs.readFileSync(EPE_MAP_PATH, "utf8")) as { map: Record<string, { epe: string; status: string }> }).map
      : {};

    console.log(`Modo ${mode}; API ${maskedBaseUrl(config.baseUrl)} (${apiEnvironment}); DB ${databaseTarget().host}/${databaseTarget().database}`);
    const client = new AssociatesApiClient(config);
    const { records: apiRecords, pages } = await fetchAllAssociates(client);
    const apiByCode = new Map(apiRecords.map((record) => [String(record.externalCode ?? "").trim(), record]));
    const apiGroupByDoc = new Map<string, number>();
    for (const record of apiRecords) {
      const key = docKey(sieDocType(record.documentType), record.documentNumber);
      apiGroupByDoc.set(key, (apiGroupByDoc.get(key) ?? 0) + 1);
    }

    const [conflicts, persons, links] = await Promise.all([
      prisma.sieAssociateRecord.findMany({
        where: { provider: "SIE", linkStatus: SieLinkStatus.CONFLICT },
        select: {
          id: true,
          externalCode: true,
          sourceDocumentType: true,
          documentNumber: true,
          sourceType: true,
          personId: true,
          person: {
            select: {
              id: true,
              documentType: true,
              documentNumber: true,
              firstName: true,
              paternalLastName: true,
              maternalLastName: true,
              contacts: { select: { email: true, phoneNumber: true } },
              addresses: { select: { street: true } },
            },
          },
        },
      }),
      prisma.person.findMany({
        where: { deletedAt: null },
        select: { id: true, documentType: true, documentNumber: true },
      }),
      prisma.siePersonLink.findMany({ select: { epeCod: true, personId: true } }),
    ]);

    const personByDoc = new Map<string, Array<{ id: number; documentType: string; documentNumber: string }>>();
    for (const person of persons) {
      const key = docKey(person.documentType, person.documentNumber);
      const list = personByDoc.get(key) ?? [];
      list.push(person);
      personByDoc.set(key, list);
    }
    const epePerson = new Map(links.map((link) => [link.epeCod, link.personId]));

    const decisions: Decision[] = [];
    for (const conflict of conflicts as ConflictRow[]) {
      const code = conflict.externalCode;
      const api = apiByCode.get(code);
      const epe = epeMap[code]?.epe ?? null;
      if (!api) {
        decisions.push({
          kind: "MANUAL_REVIEW_REQUIRED",
          code,
          currentPersonId: conflict.personId,
          newPersonId: null,
          epeCod: epe,
          reasons: ["API_RECORD_MISSING"],
          conflictReasons: [],
          statusDifference: false,
          multipleIncorporations: false,
          safeToApply: false,
          detail: "El código no aparece en el listado actual de la API.",
        });
        continue;
      }
      if (!conflict.person) {
        decisions.push({
          kind: "MANUAL_REVIEW_REQUIRED",
          code,
          currentPersonId: conflict.personId,
          newPersonId: null,
          epeCod: epe,
          reasons: ["PERSON_NOT_FOUND"],
          conflictReasons: [],
          statusDifference: false,
          multipleIncorporations: false,
          safeToApply: false,
          detail: "El registro CONFLICT no tiene persona local.",
        });
        continue;
      }

      const apiType = sieDocType(api.documentType);
      const apiKey = docKey(apiType, api.documentNumber);
      const personKey = docKey(conflict.person.documentType, conflict.person.documentNumber);
      const candidates = personByDoc.get(apiKey) ?? [];
      const conflictReasons = compareConflictFields(api, conflict.person);
      const statusDifference = conflict.sourceType !== api.sourceType;
      const multipleIncorporations = (apiGroupByDoc.get(apiKey) ?? 0) > 1;
      const epeOwner = epe ? epePerson.get(epe) : null;
      const base = {
        code,
        currentPersonId: conflict.personId,
        newPersonId: conflict.personId,
        epeCod: epe,
        reasons: [] as string[],
        conflictReasons,
        statusDifference,
        multipleIncorporations,
      };

      if (epeOwner != null && epeOwner !== conflict.person.id) {
        decisions.push({ ...base, kind: "EPECOD_CONFLICT", safeToApply: false, detail: `EPeCod ${epe} ya está vinculado a otra persona.` });
        continue;
      }
      if (candidates.length > 1) {
        decisions.push({ ...base, kind: "MULTIPLE_LOCAL_PERSONS", safeToApply: false, detail: `${candidates.length} personas locales coinciden con el documento.` });
        continue;
      }
      if (candidates.length === 0) {
        decisions.push({ ...base, kind: "MANUAL_REVIEW_REQUIRED", safeToApply: false, detail: "No hay persona local para el documento de la API." });
        continue;
      }
      if (personKey !== apiKey) {
        const candidate = candidates[0];
        if (candidate.id !== conflict.person.id) {
          decisions.push({
            ...base,
            kind: "SAFE_LINK",
            newPersonId: candidate.id,
            reasons: ["DOCUMENT_POINTS_TO_OTHER_PERSON"],
            safeToApply: true,
            detail: "El documento de la API coincide con otra persona local única; se propone re-vincular.",
          });
        } else {
          decisions.push({ ...base, kind: "DOCUMENT_MISMATCH", safeToApply: false, detail: "El documento de la API no coincide con la persona vinculada." });
        }
        continue;
      }

      decisions.push({
        ...base,
        kind: "SAFE_REPAIR",
        newPersonId: conflict.person.id,
        reasons: ["DOCUMENT_AND_IDENTITY_MATCH"],
        safeToApply: true,
        detail: "Documento y tipo coinciden; el conflicto proviene de datos auxiliares (nombres/contacto/dirección).",
      });
    }

    const ambiguous08401 = await (async () => {
      const record = await prisma.sieAssociateRecord.findUnique({
        where: { provider_externalCode: { provider: "SIE", externalCode: "08401" } },
        select: { externalCode: true, sourceDocumentType: true, documentNumber: true, personId: true, linkStatus: true },
      });
      if (!record) return { found: false };
      const matches = personByDoc.get(docKey(sieDocType(record.sourceDocumentType), record.documentNumber)) ?? [];
      const ids = matches.map((person) => person.id);
      const [apps, users, quotas] = await Promise.all([
        ids.length ? prisma.membershipApplication.findMany({ where: { personId: { in: ids } }, select: { personId: true } }) : Promise.resolve([]),
        ids.length ? prisma.user.findMany({ where: { personId: { in: ids } }, select: { personId: true } }) : Promise.resolve([]),
        ids.length ? prisma.associateQuota.findMany({ where: { personId: { in: ids } }, select: { personId: true } }) : Promise.resolve([]),
      ]);
      return {
        found: true,
        epeCod: epeMap["08401"]?.epe ?? null,
        recordStatus: record.linkStatus,
        currentPersonId: record.personId,
        localMatches: ids,
        applications: apps.length,
        users: users.length,
        quotas: quotas.length,
      };
    })();

    const unsupported = await (async () => {
      const records = await prisma.sieAssociateRecord.findMany({
        where: { provider: "SIE", linkStatus: SieLinkStatus.UNLINKED },
        select: { externalCode: true, sourceDocumentType: true, documentNumber: true },
      });
      return records.map((record) => {
        const matches = persons.filter((person) => normDoc(person.documentNumber) === normDoc(record.documentNumber));
        return {
          code: record.externalCode,
          documentType: record.sourceDocumentType,
          maskedDocument: maskDocument(record.documentNumber),
          localMatches: matches.length,
          localPersonIds: matches.map((person) => person.id),
          action: "PENDING_SECOND_PHASE",
        };
      });
    })();

    const special99990004 = await (async () => {
      const record = await prisma.sieAssociateRecord.findUnique({
        where: { provider_externalCode: { provider: "SIE", externalCode: "99990004" } },
        select: { linkStatus: true, personId: true },
      });
      if (!record) return { found: false };
      const [quotas, applications, users] = await Promise.all([
        record.personId ? prisma.associateQuota.count({ where: { personId: record.personId } }) : 0,
        record.personId ? prisma.membershipApplication.count({ where: { personId: record.personId } }) : 0,
        record.personId ? prisma.user.count({ where: { personId: record.personId } }) : 0,
      ]);
      return {
        found: true,
        linkStatus: record.linkStatus,
        personId: record.personId,
        epeCod: epeMap["99990004"]?.epe ?? "99999999904",
        quotas,
        applications,
        users,
        action: "KEEP_SPECIAL_DO_NOT_USE_FOR_CORRELATIVE",
      };
    })();

    const multiple299 = await (async () => {
      const rows = await prisma.sieAssociateRecord.findMany({
        where: { provider: "SIE", personId: { not: null } },
        select: { personId: true, externalCode: true, sourceType: true },
      });
      const counts = new Map<number, number>();
      for (const row of rows) {
        if (row.personId != null) counts.set(row.personId, (counts.get(row.personId) ?? 0) + 1);
      }
      const top = [...counts.entries()].sort((left, right) => right[1] - left[1])[0];
      const personId = top?.[0] ?? null;
      if (!personId) return { found: false };
      const personRows = rows.filter((row) => row.personId === personId);
      const statuses: Record<string, number> = {};
      for (const row of personRows) statuses[row.sourceType] = (statuses[row.sourceType] ?? 0) + 1;
      const [quotas, applications] = await Promise.all([
        prisma.associateQuota.count({ where: { personId } }),
        prisma.membershipApplication.count({ where: { personId } }),
      ]);
      const epe = personRows[0] ? epeMap[personRows[0].externalCode]?.epe ?? null : null;
      return {
        found: true,
        personId,
        codes: personRows.length,
        statuses,
        quotas,
        applications,
        epeCod: epe,
        action: "PRESERVE_ALL_NO_CURRENT_CODE",
      };
    })();

    const generation = {
      associateCodeServiceActive: "AssociateProvisioningService.ts:21 llama a associateCodeService.assignForPerson",
      callSites: [
        "AssociateAccessService.ts:169,218",
        "ReviewComiteService.ts:158",
        "ManualPaymentRegistrationService.ts:225",
        "PaymentService.ts:241",
        "ApplicationStatusCalculatorService.ts:14",
        "UpdateDraftService.ts:579",
        "app/api/afiliaciones/expedientes/[id]/status/route.ts:158",
      ],
      sequenceLastValue: (
        await prisma.associateCodeSequence.findUnique({ where: { id: 1 }, select: { lastValue: true } })
      )?.lastValue ?? null,
      internalCodes: await prisma.person.count({ where: { associateCode: { not: null } } }),
      proposal:
        "Desactivar la llamada en AssociateProvisioningService y/o agregar un flag ASSOCIATE_INTERNAL_CODE_GENERATION_ENABLED=false en AssociateCodeService; conservar persons.associate_code y associate_code_sequence sin eliminarlos.",
    };

    const visualization = {
      directory: "Usa resolveInstitutionalCode() con selectCurrentInstitutionalCode y no fabrica A-{personId}.",
      detail: "Muestra Código institucional (SIE) separado de Código interno.",
      export: "Columna Código Institucional usa resolveInstitutionalCode; Código Interno queda separado.",
      card: "cardData.ts prioriza el código SIE; no usa A-{personId}.",
      portal: "Usa user.institutionalCode (SIE); si no existe muestra 'Pendiente de revisión'.",
      wallet: "walletState.ts ya no usa A-{personId}; sin código oficial muestra PENDIENTE.",
      access: "control-accesos: la búsqueda de identidad prioriza el código SIE; movimientos, presencia y export de accesos conservan associateCode como identificador técnico.",
      activationEmail: "account-activation usa selectCurrentInstitutionalCode; no muestra el código interno A-.",
      certificates: "No se encontró un generador de certificados que use associateCode; validar en siguiente fase si se incorpora.",
    };

    const before = await loadMetrics(prisma, apiByCode);
    const classification = countKinds(decisions);
    if (ambiguous08401.found) classification.MULTIPLE_LOCAL_PERSONS += 1;
    classification.UNSUPPORTED_DOCUMENT += unsupported.length;
    if (special99990004.found) classification.SPECIAL_CODE += 1;
    const conflictReasons = countReasons(decisions);
    const safe = decisions.filter((decision) => decision.safeToApply);
    const apply: Record<string, unknown> = { attempted: 0, repaired: 0, linked: 0, skipped: 0, failed: 0, safe: safe.length };
    const errors: Array<{ code: string; message: string }> = [];

    if (mode === "apply" && safe.length > 0) {
      const backupPath = path.join(REPORT_DIR, `backup-${runId}.json`);
      fs.writeFileSync(
        backupPath,
        JSON.stringify(
          {
            runId,
            generatedAt,
            note: "Respaldo lógico de link_status/person_id antes de la conciliación. Sin datos personales.",
            items: safe.map((decision) => ({
              code: decision.code,
              kind: decision.kind,
              oldPersonId: decision.currentPersonId,
              newPersonId: decision.newPersonId,
              epeCod: decision.epeCod,
            })),
          },
          null,
          2,
        ),
      );

      for (const decision of safe) {
        apply.attempted = Number(apply.attempted) + 1;
        try {
          const result = await applyDecision(prisma, decision, runId);
          if (result === "UPDATED") {
            if (decision.kind === "SAFE_REPAIR") apply.repaired = Number(apply.repaired) + 1;
            else apply.linked = Number(apply.linked) + 1;
          } else {
            apply.skipped = Number(apply.skipped) + 1;
          }
        } catch (error) {
          apply.failed = Number(apply.failed) + 1;
          errors.push({ code: decision.code, message: error instanceof Error ? error.message : String(error) });
        }
      }
    }

    const after = await loadMetrics(prisma, apiByCode);
    const epeValues = decisions.map((decision) => decision.epeCod).filter((value): value is string => Boolean(value));
    const epe = {
      conflictCodesWithEpe: epeValues.length,
      distinctEpe: new Set(epeValues).size,
      multipleIncorporationsConflicts: decisions.filter((decision) => decision.multipleIncorporations).length,
      statusDifferencesInConflicts: decisions.filter((decision) => decision.statusDifference).length,
      epeFor08401: epeMap["08401"]?.epe ?? null,
      epeFor99990004: epeMap["99990004"]?.epe ?? "99999999904",
      source: "Consulta de solo lectura a siemax3 local; el endpoint de personas no estuvo disponible.",
    };

    const report = {
      runId,
      generatedAt,
      mode,
      apiHost: maskedBaseUrl(config.baseUrl),
      apiEnvironment,
      database: databaseTarget(),
      extraction: {
        pages,
        recordsReceived: apiRecords.length,
        distinctCodes: apiByCode.size,
        conflictsLoaded: conflicts.length,
        personApiProbe: "POST /asociados/personas/consulta: QA 404; backend local 8080 403 con credenciales actuales",
      },
      classification,
      conflictReasons,
      before,
      after,
      apply,
      epe,
      ambiguous08401,
      unsupported,
      special99990004,
      multiple299,
      generation,
      visualization,
      errors,
    };

    const jsonPath = path.join(REPORT_DIR, `report-${runId}.json`);
    const mdPath = path.join(REPORT_DIR, `report-${runId}.md`);
    fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2));
    fs.writeFileSync(mdPath, toMarkdown(report as unknown as Record<string, unknown>));

    console.log(JSON.stringify({
      mode,
      runId,
      apiEnvironment,
      pages,
      records: apiRecords.length,
      conflicts: conflicts.length,
      classification,
      conflictReasons,
      before,
      after,
      apply,
      epe,
      ambiguous08401,
      unsupported: unsupported.length,
      special99990004,
      multiple299: multiple299.found ? { personId: multiple299.personId, codes: multiple299.codes, statuses: multiple299.statuses, epeCod: multiple299.epeCod } : null,
      report: mdPath,
    }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
