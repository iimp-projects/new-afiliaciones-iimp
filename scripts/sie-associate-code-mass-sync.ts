import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { PrismaClient, SieLinkStatus } from "@prisma/client";
import { AssociatesApiClient } from "../modules/afiliaciones/associates-integration/Clients/AssociatesApiClient";
import { AssociatesApiError } from "../modules/afiliaciones/associates-integration/Clients/AssociatesApiError";
import { getAssociatesApiConfig } from "../modules/afiliaciones/associates-integration/Config/AssociatesApiConfig";
import { mapSieDocumentType } from "../modules/afiliaciones/associates-integration/Mappers/SieAssociateListMapper";
import { maskDocument } from "../modules/afiliaciones/associates-integration/Services/SieActiveCodeSyncService";
import { isValidInstitutionalCode } from "../modules/shared/Utils/institutionalCode";
import {
  classifyInstitutionalAssociate,
  normalizeDocumentForMatch,
  type InstitutionalMassSyncDecision,
  type InstitutionalMassSyncDecisionKind,
  type InstitutionalMassSyncExistingRecord,
  type InstitutionalMassSyncPerson,
} from "../modules/afiliaciones/associates-integration/Services/InstitutionalAssociateMassSyncService";
import type { SanitizedSieAssociate } from "../modules/afiliaciones/associates-integration/Models/SieAssociateList";
import { assertExecutionTarget } from "./sie-execution-guard";

const PAGE_SIZE = 500;
const MAX_PAGES = 100;
const REQUEST_GAP_MS = 1_200;
const APPLY_BATCH_SIZE = 25;
const MAX_CODES_PER_PERSON_FOR_AUTO = 10;
const REPORT_DIR = path.join(process.cwd(), "reports", "sie-associate-code-mass-sync");

const KINDS: InstitutionalMassSyncDecisionKind[] = [
  "MATCHED",
  "STATUS_DIFFERENCE",
  "LINK_MISSING_RECORD",
  "LINK_UNLINKED_RECORD",
  "MISSING_CODE",
  "MISSING_ASSOCIATE_RECORD",
  "INTERNAL_CODE_PRESENT",
  "PERSON_NOT_FOUND",
  "AMBIGUOUS_DOCUMENT",
  "UNSUPPORTED_DOCUMENT",
  "IDENTITY_CONFLICT",
  "MULTIPLE_CODES",
  "SPECIAL_CODE",
  "DUPLICATE_CODE",
  "API_NOT_FOUND",
];

type Mode = "preview" | "apply";

type PlanItem = {
  api: SanitizedSieAssociate;
  decision: InstitutionalMassSyncDecision;
  maskedDocument: string;
};

type PendingItem = {
  kind: InstitutionalMassSyncDecisionKind;
  code: string;
  personId: number | null;
  documentType: string;
  maskedDocument: string;
  reason: string;
  candidates?: number;
  existingPersonId?: number | null;
  groupSize?: number;
};

type Metrics = {
  totalRecords: number;
  linkedRecords: number;
  unlinkedRecords: number;
  conflictRecords: number;
  distinctLocalCodes: number;
  distinctLinkedPersons: number;
  internalCodes: number;
  missingApiCodes: number;
  extraLocalCodes: number;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function safeText(value: string | null | undefined): string | null {
  const text = String(value ?? "").trim();
  return text.length > 0 ? text : null;
}

function maskedUrlHost(baseUrl: string): string {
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
    return {
      host: url.hostname,
      database: decodeURIComponent(url.pathname.replace(/^\//, "")),
    };
  } catch {
    return { host: "(invalid)", database: "(invalid)" };
  }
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
    throw new Error(`La API declara ${first.totalPaginas} pÃ¡ginas; supera el mÃ¡ximo de seguridad ${MAX_PAGES}.`);
  }
  const records = [...first.associates];
  let pages = 1;
  for (let page = 2; page <= first.totalPaginas; page += 1) {
    await sleep(REQUEST_GAP_MS);
    const next = await withRateLimit(() => client.listAssociates({ pagina: page, tamanioPagina: PAGE_SIZE }));
    records.push(...next.associates);
    pages += 1;
    if (pages % 5 === 0) console.log(`SIE API: ${pages}/${first.totalPaginas} pÃ¡ginas, ${records.length} registros.`);
  }
  return { records, pages };
}

function buildDocumentKey(documentType: string, documentNumber: string): string {
  return `${documentType}|${normalizeDocumentForMatch(documentNumber)}`;
}

function duplicateCodes(records: SanitizedSieAssociate[]): Set<string> {
  const seen = new Map<string, string>();
  const duplicates = new Set<string>();
  for (const record of records) {
    const code = String(record.externalCode ?? "").trim();
    const document = normalizeDocumentForMatch(record.documentNumber);
    if (!code) continue;
    const previous = seen.get(code);
    if (previous === undefined) {
      seen.set(code, document);
    } else if (previous !== document) {
      duplicates.add(code);
    }
  }
  return duplicates;
}

async function loadMetrics(
  prisma: PrismaClient,
  apiCodes: Set<string>,
): Promise<Metrics> {
  const [rows, internalCodes] = await Promise.all([
    prisma.sieAssociateRecord.findMany({
      where: { provider: "SIE" },
      select: { externalCode: true, personId: true, linkStatus: true },
    }),
    prisma.person.count({ where: { associateCode: { not: null } } }),
  ]);
  const localCodes = new Set(rows.map((row) => row.externalCode));
  const linkedPersons = new Set(rows.filter((row) => row.linkStatus === SieLinkStatus.LINKED && row.personId != null).map((row) => row.personId as number));
  return {
    totalRecords: rows.length,
    linkedRecords: rows.filter((row) => row.linkStatus === SieLinkStatus.LINKED).length,
    unlinkedRecords: rows.filter((row) => row.linkStatus === SieLinkStatus.UNLINKED).length,
    conflictRecords: rows.filter((row) => row.linkStatus === SieLinkStatus.CONFLICT).length,
    distinctLocalCodes: localCodes.size,
    distinctLinkedPersons: linkedPersons.size,
    internalCodes,
    missingApiCodes: [...apiCodes].filter((code) => !localCodes.has(code)).length,
    extraLocalCodes: [...localCodes].filter((code) => !apiCodes.has(code)).length,
  };
}

function countByKind(items: PlanItem[]): Record<string, number> {
  const counts: Record<string, number> = Object.fromEntries(KINDS.map((kind) => [kind, 0]));
  for (const item of items) counts[item.decision.kind] += 1;
  return counts;
}

function buildPending(
  items: PlanItem[],
  duplicateCodeSet: Set<string>,
  personCandidateCounts: Map<string, number>,
  apiCodes: Set<string>,
  existingRecords: InstitutionalMassSyncExistingRecord[],
): PendingItem[] {
  const pending: PendingItem[] = [];
  for (const item of items) {
    const decision = item.decision;
    if (
      decision.kind === "MATCHED" ||
      decision.kind === "MISSING_CODE" ||
      decision.kind === "MISSING_ASSOCIATE_RECORD" ||
      decision.kind === "INTERNAL_CODE_PRESENT" ||
      decision.kind === "LINK_MISSING_RECORD" ||
      decision.kind === "LINK_UNLINKED_RECORD"
    ) {
      continue;
    }
    pending.push({
      kind: decision.kind,
      code: decision.code,
      personId: decision.personId,
      documentType: item.api.documentType,
      maskedDocument: maskDocument(item.api.documentNumber),
      reason: decision.reason,
      candidates: personCandidateCounts.get(buildDocumentKey(item.api.documentType, item.api.documentNumber)),
      existingPersonId: decision.existingRecordId != null ? decision.personId : undefined,
    });
  }

  for (const record of existingRecords) {
    if (apiCodes.has(record.externalCode)) continue;
    pending.push({
      kind: isValidInstitutionalCode(record.externalCode) ? "API_NOT_FOUND" : "SPECIAL_CODE",
      code: record.externalCode,
      personId: record.personId,
      documentType: "",
      maskedDocument: "â€”",
      reason: isValidInstitutionalCode(record.externalCode)
        ? "Registro local no recuperable con la API actual; queda pendiente de la segunda fase."
        : "CÃ³digo especial o dummy; no se usa para actualizaciÃ³n ni para el correlativo.",
    });
  }

  for (const code of duplicateCodeSet) {
    if (!pending.some((entry) => entry.code === code && entry.kind === "DUPLICATE_CODE")) {
      pending.push({
        kind: "DUPLICATE_CODE",
        code,
        personId: null,
        documentType: "",
        maskedDocument: "â€”",
        reason: "CÃ³digo duplicado en la API.",
      });
    }
  }
  return pending;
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
    classification: Record<string, unknown>;
    before: Record<string, unknown>;
    after: Record<string, unknown>;
    apply: Record<string, unknown>;
    correlative: { maxCode: string | null; nextCode: string | null; specialCodes: string[] };
    pending: PendingItem[];
    errors: unknown;
  };
  const lines: string[] = [];
  lines.push("# SIE-ASSOCIATE-CODE-MASS-SYNC-03");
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
  for (const [key, value] of Object.entries(r.extraction)) {
    lines.push(`| ${key} | ${value} |`);
  }
  lines.push("");
  lines.push("## Clasificación");
  lines.push("");
  lines.push("| Clasificación | Cantidad |");
  lines.push("|---|---:|");
  for (const [key, value] of Object.entries(r.classification)) {
    lines.push(`| ${key} | ${value} |`);
  }
  lines.push("");
  lines.push("## Métricas antes/después");
  lines.push("");
  lines.push("| Indicador | Antes | Después |");
  lines.push("|---|---:|---:|");
  for (const key of Object.keys(r.before)) {
    lines.push(`| ${key} | ${r.before[key]} | ${r.after[key]} |`);
  }
  lines.push("");
  lines.push("## Aplicación");
  lines.push("");
  lines.push("| Métrica | Valor |");
  lines.push("|---|---:|");
  for (const [key, value] of Object.entries(r.apply)) {
    lines.push(`| ${key} | ${value} |`);
  }
  lines.push("");
  lines.push("## Correlativo observado");
  lines.push("");
  lines.push(`- Mayor código de 5 dígitos observado: ${r.correlative.maxCode}`);
  lines.push(`- Siguiente hipotético: ${r.correlative.nextCode}`);
  lines.push(`- Códigos especiales vistos: ${r.correlative.specialCodes.join(", ") || "ninguno"}`);
  lines.push("");
  lines.push("## Pendientes");
  lines.push("");
  lines.push("| Tipo | Código | Persona | Documento | Motivo |");
  lines.push("|---|---:|---:|---|---|");
  for (const item of r.pending.slice(0, 200)) {
    lines.push(`| ${item.kind} | ${item.code} | ${item.personId ?? ""} | ${item.documentType} ${item.maskedDocument} | ${item.reason.replace(/\|/g, "/")} |`);
  }
  if (r.pending.length > 200) {
    lines.push(`| ... | | | | ${r.pending.length - 200} pendientes adicionales en el JSON |`);
  }
  lines.push("");
  lines.push("## Errores");
  lines.push("");
  lines.push("```json");
  lines.push(JSON.stringify(r.errors, null, 2));
  lines.push("```");
  return lines.join("\n");
}
async function applyItem(
  prisma: PrismaClient,
  item: PlanItem,
  categoryId: number | null,
  runId: string,
): Promise<{ action: "CREATED" | "UPDATED"; code: string; personId: number | null; before: Record<string, unknown> | null }> {
  const decision = item.decision;
  if (decision.personId == null) throw new Error("PERSON_NOT_FOUND");
  const now = new Date();

  return prisma.$transaction(async (tx) => {
    const existing = await tx.sieAssociateRecord.findUnique({
      where: { provider_externalCode: { provider: "SIE", externalCode: decision.code } },
    });

    if (existing) {
      if (existing.personId != null && existing.personId !== decision.personId) {
        throw new Error("IDENTITY_CONFLICT: el cÃ³digo ya pertenece a otra persona.");
      }
      if (existing.linkStatus === SieLinkStatus.CONFLICT) {
        throw new Error("IDENTITY_CONFLICT: el registro estÃ¡ en CONFLICT.");
      }
      const updated = await tx.sieAssociateRecord.update({
        where: { id: existing.id },
        data: {
          personId: decision.personId,
          sourceDocumentType: safeText(item.api.documentType),
          documentNumber: safeText(item.api.documentNumber),
          sourceType: decision.sourceType,
          sourceDescription: safeText(decision.sourceDescription),
          categoryId: categoryId ?? existing.categoryId ?? null,
          linkStatus: SieLinkStatus.LINKED,
          lastSyncedAt: now,
        },
      });
      await tx.auditLog.create({
        data: {
          traceId: runId,
          action: "SIE_INSTITUTIONAL_MASS_SYNC_LINK",
          entity: "SieAssociateRecord",
          entityId: decision.code,
          oldValues: {
            personId: existing.personId,
            linkStatus: existing.linkStatus,
            sourceType: existing.sourceType,
            categoryId: existing.categoryId,
          },
          newValues: {
            personId: updated.personId,
            linkStatus: updated.linkStatus,
            sourceType: updated.sourceType,
            categoryId: updated.categoryId,
            runId,
          },
        },
      });
      return {
        action: "UPDATED" as const,
        code: decision.code,
        personId: updated.personId,
        before: {
          id: existing.id,
          personId: existing.personId,
          linkStatus: existing.linkStatus,
          sourceType: existing.sourceType,
          categoryId: existing.categoryId,
        },
      };
    }

    const created = await tx.sieAssociateRecord.create({
      data: {
        provider: "SIE",
        externalCode: decision.code,
        sourceDocumentType: safeText(item.api.documentType),
        documentNumber: safeText(item.api.documentNumber),
        sourceType: decision.sourceType,
        sourceDescription: safeText(decision.sourceDescription),
        personId: decision.personId,
        categoryId,
        linkStatus: SieLinkStatus.LINKED,
        lastSyncedAt: now,
      },
    });
    await tx.auditLog.create({
      data: {
        traceId: runId,
        action: "SIE_INSTITUTIONAL_MASS_SYNC_CREATE",
        entity: "SieAssociateRecord",
        entityId: decision.code,
        newValues: {
          personId: created.personId,
          linkStatus: created.linkStatus,
          sourceType: created.sourceType,
          categoryId: created.categoryId,
          runId,
        },
      },
    });
    return { action: "CREATED" as const, code: decision.code, personId: created.personId, before: null };
  });
}

async function main(): Promise<void> {
  const mode: Mode = process.argv[2] === "apply" ? "apply" : "preview";
  const confirmed = process.argv[3] === "confirm" || process.argv.includes("--confirm");
  assertExecutionTarget(process.argv);

  if (mode === "apply" && !confirmed) {
    console.log(JSON.stringify({ mode, error: "El modo apply requiere confirmaciÃ³n explÃ­cita: apply confirm" }, null, 2));
    return;
  }

  const runId = new Date().toISOString().replace(/[:.]/g, "-");
  const generatedAt = new Date().toISOString();
  const config = getAssociatesApiConfig();
  const apiEnvironment = /pruebas|qa/i.test(config.baseUrl) ? "PRUEBAS/QA (no producciÃ³n)" : "NO CLASIFICADO";
  const database = databaseTarget();
  const prisma = new PrismaClient();

  try {
    fs.mkdirSync(REPORT_DIR, { recursive: true });

    console.log(`Modo ${mode}; API ${maskedUrlHost(config.baseUrl)} (${apiEnvironment}); DB ${database.host}/${database.database}`);
    const client = new AssociatesApiClient(config);
    const { records: apiRecords, pages } = await fetchAllAssociates(client);
    const apiCodes = new Set(apiRecords.map((record) => String(record.externalCode ?? "").trim()).filter(Boolean));
    const duplicateCodeSet = duplicateCodes(apiRecords);

    const [persons, existingRecords, categories] = await Promise.all([
      prisma.person.findMany({
        where: { deletedAt: null },
        select: { id: true, documentType: true, documentNumber: true, associateCode: true },
      }),
      prisma.sieAssociateRecord.findMany({
        where: { provider: "SIE" },
        select: {
          id: true,
          externalCode: true,
          personId: true,
          linkStatus: true,
          sourceType: true,
          sourceDescription: true,
          categoryId: true,
        },
      }),
      prisma.membershipCategory.findMany({ select: { id: true, code: true } }),
    ]);

    const categoryByCode = new Map(categories.map((category) => [category.code, category.id]));
    const personByDocument = new Map<string, InstitutionalMassSyncPerson[]>();
    for (const person of persons) {
      const key = buildDocumentKey(person.documentType, person.documentNumber);
      const list = personByDocument.get(key) ?? [];
      list.push({
        id: person.id,
        documentType: person.documentType,
        documentNumber: person.documentNumber,
        associateCode: person.associateCode,
      });
      personByDocument.set(key, list);
    }

    const recordByCode = new Map<string, InstitutionalMassSyncExistingRecord>();
    const recordsByPerson = new Map<number, InstitutionalMassSyncExistingRecord[]>();
    for (const record of existingRecords) {
      recordByCode.set(record.externalCode, record);
      if (record.personId != null) {
        const list = recordsByPerson.get(record.personId) ?? [];
        list.push(record);
        recordsByPerson.set(record.personId, list);
      }
    }

    const apiGroups = new Map<string, SanitizedSieAssociate[]>();
    for (const record of apiRecords) {
      const appType = mapSieDocumentType(record.documentType);
      const key = appType
        ? buildDocumentKey(appType, record.documentNumber)
        : `UNSUPPORTED|${record.documentType}|${normalizeDocumentForMatch(record.documentNumber)}`;
      const list = apiGroups.get(key) ?? [];
      list.push(record);
      apiGroups.set(key, list);
    }

    const items: PlanItem[] = [];
    const personCandidateCounts = new Map<string, number>();
    for (const api of apiRecords) {
      const code = String(api.externalCode ?? "").trim();
      const appType = mapSieDocumentType(api.documentType);
      const key = appType
        ? buildDocumentKey(appType, api.documentNumber)
        : `UNSUPPORTED|${api.documentType}|${normalizeDocumentForMatch(api.documentNumber)}`;
      const candidates = appType ? (personByDocument.get(key) ?? []) : [];
      personCandidateCounts.set(key, candidates.length);
      const person = candidates.length === 1 ? candidates[0] : null;
      const existingByCode = recordByCode.get(code) ?? null;
      const personRecords = person ? (recordsByPerson.get(person.id) ?? []) : [];
      const decision = classifyInstitutionalAssociate({
        record: {
          documentType: api.documentType,
          documentNumber: api.documentNumber,
          externalCode: code,
          sourceType: api.sourceType,
          sourceDescription: api.sourceDescription ?? null,
        },
        person,
        ambiguousPerson: candidates.length > 1,
        unsupportedDocument: !appType,
        existingByCode,
        personRecords,
        apiGroupSize: apiGroups.get(key)?.length ?? 1,
        duplicateCode: duplicateCodeSet.has(code),
        maxCodesPerPersonForAuto: MAX_CODES_PER_PERSON_FOR_AUTO,
      });
      items.push({
        api,
        decision,
        maskedDocument: maskDocument(api.documentNumber),
      });
    }

    const classification = countByKind(items);
    const safeItems = items.filter((item) => item.decision.safeToApply);
    const pending = buildPending(items, duplicateCodeSet, personCandidateCounts, apiCodes, existingRecords);
    const before = await loadMetrics(prisma, apiCodes);

    const observedCodes = apiRecords
      .map((record) => String(record.externalCode ?? "").trim())
      .filter((code) => /^\d+$/.test(code));
    const maxCode = observedCodes.length > 0 ? observedCodes.sort((a, b) => Number(a) - Number(b)).slice(-1)[0] : null;
    const nextCode = maxCode ? String(Number(maxCode) + 1) : null;
    const specialCodes = [...new Set(observedCodes.filter((code) => code.length !== 5 || code === "99990004"))];

    const apply: Record<string, unknown> = {
      attempted: 0,
      created: 0,
      updated: 0,
      failed: 0,
      skippedUnsafe: items.length - safeItems.length,
    };
    const errors: Array<{ code: string; kind: string; message: string }> = [];

    if (mode === "apply") {
      const backupPath = path.join(REPORT_DIR, `backup-${runId}.json`);
      fs.writeFileSync(
        backupPath,
        JSON.stringify(
          {
            runId,
            generatedAt,
            note: "Respaldo lÃ³gico sin datos personales: estado previo de los cÃ³digos que se van a crear/actualizar.",
            items: safeItems.map((item) => ({
              code: item.decision.code,
              kind: item.decision.kind,
              before: item.decision.existingRecordId == null
                ? null
                : (() => {
                    const record = recordByCode.get(item.decision.code);
                    return record
                      ? {
                          id: record.id,
                          personId: record.personId,
                          linkStatus: record.linkStatus,
                          sourceType: record.sourceType,
                          categoryId: record.categoryId,
                        }
                      : null;
                  })(),
            })),
          },
          null,
          2,
        ),
      );

      for (let index = 0; index < safeItems.length; index += APPLY_BATCH_SIZE) {
        const batch = safeItems.slice(index, index + APPLY_BATCH_SIZE);
        for (const item of batch) {
          apply.attempted = Number(apply.attempted) + 1;
          try {
            const categoryId = categoryByCode.get(item.decision.sourceType) ?? null;
            const result = await applyItem(prisma, item, categoryId, runId);
            if (result.action === "CREATED") apply.created = Number(apply.created) + 1;
            else apply.updated = Number(apply.updated) + 1;
          } catch (error) {
            apply.failed = Number(apply.failed) + 1;
            errors.push({
              code: item.decision.code,
              kind: item.decision.kind,
              message: error instanceof Error ? error.message : String(error),
            });
          }
        }
        fs.writeFileSync(
          path.join(REPORT_DIR, `checkpoint-${runId}.json`),
          JSON.stringify({ runId, processed: Math.min(index + batch.length, safeItems.length), total: safeItems.length, errors }, null, 2),
        );
      }
    }

    const after = await loadMetrics(prisma, apiCodes);
    const report = {
      runId,
      generatedAt,
      mode,
      apiHost: maskedUrlHost(config.baseUrl),
      apiEnvironment,
      database,
      extraction: {
        pages,
        recordsReceived: apiRecords.length,
        distinctCodes: apiCodes.size,
        distinctDocuments: new Set(apiRecords.map((record) => buildDocumentKey(record.documentType, normalizeDocumentForMatch(record.documentNumber)))).size,
      },
      classification,
      before,
      after,
      apply,
      correlative: { maxCode, nextCode, specialCodes },
      pending,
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
      codes: apiCodes.size,
      classification,
      before,
      after,
      apply,
      maxCode,
      nextCode,
      pending: pending.length,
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

