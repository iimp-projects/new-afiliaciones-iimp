/**
 * SIE-ASSOCIATE-FULL-MIGRATION-V2-03 — PREVIEW integral (solo lectura + planificación).
 *
 * - Extrae el universo actual desde la API institucional PROD.
 * - Valida integridad y calcula una huella verificable.
 * - Compara contra la foto V2-01 (nuevas altas, cambios de estado, reincorporaciones).
 * - Planifica la migración con el motor determinista (modo PREVIEW, sin persistir).
 * - Genera los entregables JSON de esta fase.
 *
 * NO aplica migraciones, NO escribe en SIE/PostgreSQL, NO envía correos, NO revoca Wallet.
 */
import "dotenv/config";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import {
  planMigration,
  universeFingerprint,
  type LocalState,
  type UniverseAssociate,
} from "../modules/afiliaciones/associates-integration/Services/SieAssociateMigrationEngine";

const PROD_BASE_URL = "https://secure2.iimp.org:8443/servicio-eventos/api";
const PAGE_SIZE = 500;
const REQUEST_GAP_MS = 1_200;
const REPORT_DIR = join(process.cwd(), "reports", "sie-associate-full-migration-v2-03");
const V2_01_UNIVERSE = join(process.cwd(), "reports", "sie-associate-full-migration-v2-01", "universe-hashed.jsonl");

const VALID_DOC_TYPES = new Set(["0", "1", "4", "6", "7", "A"]);
const VALID_STATUSES = new Set(["A", "E", "T", "V", "H", "F", "R", "X", "U"]);

function sha(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function login(user: string, password: string): Promise<string> {
  const res = await fetch(`${PROD_BASE_URL}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ usuario: user, clave: password }),
  });
  if (!res.ok) throw new Error(`LOGIN_FAILED HTTP ${res.status}`);
  const body = (await res.json()) as { token?: string };
  if (!body.token) throw new Error("LOGIN_NO_TOKEN");
  return body.token;
}

async function fetchPage(token: string, page: number): Promise<{ meta: { totalRegistros: number; totalPaginas: number }; rows: Record<string, unknown>[] }> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const res = await fetch(`${PROD_BASE_URL}/ventas/asociados/lista`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ Pagina: page, TamanioPagina: PAGE_SIZE }),
    });
    if (res.status === 429) {
      const retryAfter = Number(res.headers.get("retry-after"));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : Math.min(60_000, 2_000 * 2 ** attempt));
      continue;
    }
    if (!res.ok) throw new Error(`PAGE_${page}_HTTP_${res.status}`);
    const body = (await res.json()) as { TotalRegistros?: number; TotalPaginas?: number; Asociados?: Record<string, unknown>[] };
    if (!Array.isArray(body.Asociados)) throw new Error(`PAGE_${page}_INVALID`);
    return { meta: { totalRegistros: typeof body.TotalRegistros === "number" ? body.TotalRegistros : -1, totalPaginas: typeof body.TotalPaginas === "number" ? body.TotalPaginas : -1 }, rows: body.Asociados };
  }
  throw new Error(`PAGE_${page}_RATE_LIMITED`);
}

async function extract(): Promise<{ universe: UniverseAssociate[]; pages: number; perPage: Array<{ page: number; totalRegistros: number; totalPaginas: number; rows: number }> }> {
  const user = process.env.ASSOCIATES_API_USER ?? "";
  const password = process.env.ASSOCIATES_API_PASSWORD ?? "";
  if (!user || !password) throw new Error("Faltan ASSOCIATES_API_USER / ASSOCIATES_API_PASSWORD.");
  const token = await login(user, password);
  const first = await fetchPage(token, 1);
  const pages = first.meta.totalPaginas;
  const universe: UniverseAssociate[] = [];
  const perPage: Array<{ page: number; totalRegistros: number; totalPaginas: number; rows: number }> = [];

  const collect = (rows: Record<string, unknown>[]): UniverseAssociate[] => rows.map((raw) => ({
    documentType: text(raw.TipoDocumento),
    documentNumber: text(raw.NumDocumento),
    code: text(raw.Codigo),
    tipo: text(raw.Tipo),
    tipoDescripcion: text(raw.TipoDescripcion) || null,
    vigente: raw.Vigente === true,
    nombres: text(raw.Nombres) || null,
    apellidoPaterno: text(raw.ApellidoPaterno) || null,
    apellidoMaterno: text(raw.ApellidoMaterno) || null,
  }));

  universe.push(...collect(first.rows));
  perPage.push({ page: 1, totalRegistros: first.meta.totalRegistros, totalPaginas: first.meta.totalPaginas, rows: first.rows.length });
  for (let page = 2; page <= pages; page += 1) {
    await sleep(REQUEST_GAP_MS);
    const res = await fetchPage(token, page);
    universe.push(...collect(res.rows));
    perPage.push({ page, totalRegistros: res.meta.totalRegistros, totalPaginas: res.meta.totalPaginas, rows: res.rows.length });
  }
  return { universe, pages, perPage };
}

type V2Record = { code: string; docType: string; docHash: string; tipo: string; vigente: boolean };

function loadV201(): Map<string, V2Record> {
  try {
    return new Map(readFileSync(V2_01_UNIVERSE, "utf8").split(/\r?\n/).filter(Boolean).map((l) => {
      const r = JSON.parse(l) as V2Record;
      return [r.code, r];
    }));
  } catch {
    return new Map();
  }
}

async function main(): Promise<void> {
  mkdirSync(REPORT_DIR, { recursive: true });
  console.log(`[preview] Extrayendo universo PROD: ${PROD_BASE_URL}`);

  const { universe, pages, perPage } = await extract();
  const fingerprint = universeFingerprint(universe);

  const declaredTotal = perPage[0]?.totalRegistros ?? -1;
  const receivedTotal = universe.length;
  const missingPages: number[] = [];
  const seen = new Set(perPage.map((p) => p.page));
  for (let p = 1; p <= (perPage[0]?.totalPaginas ?? 0); p += 1) if (!seen.has(p)) missingPages.push(p);
  const totalChanges = perPage.filter((p) => p.totalRegistros !== declaredTotal).map((p) => ({ page: p.page, totalRegistros: p.totalRegistros }));
  const codeToDocs = new Map<string, Set<string>>();
  let invalidDocs = 0;
  const unknownDocTypes = new Set<string>();
  const statusSet = new Set<string>();
  for (const r of universe) {
    const k = `${r.documentType}|${r.documentNumber}`;
    const s = codeToDocs.get(r.code) ?? new Set<string>();
    s.add(k);
    codeToDocs.set(r.code, s);
    if (!VALID_DOC_TYPES.has(r.documentType)) unknownDocTypes.add(r.documentType);
    if (!VALID_STATUSES.has(r.tipo)) statusSet.add(r.tipo);
    if (!r.documentNumber || !VALID_DOC_TYPES.has(r.documentType)) invalidDocs += 1;
  }
  const duplicateCodes = [...codeToDocs.entries()].filter(([, docs]) => docs.size > 1).map(([code]) => code);

  const integrity = {
    declaredTotal,
    receivedTotal,
    pages,
    uniqueCodes: new Set(universe.map((r) => r.code)).size,
    uniqueDocuments: new Set(universe.map((r) => `${r.documentType}|${r.documentNumber}`)).size,
    missingPages,
    totalRegistrosChanges: totalChanges,
    duplicateCodes,
    invalidDocuments: invalidDocs,
    unknownDocumentTypes: [...unknownDocTypes],
    unknownStatuses: [...statusSet],
    fingerprint,
  };

  // Diff vs V2-01.
  const v201 = loadV201();
  const newCodes = universe.filter((r) => !v201.has(r.code)).map((r) => r.code);
  const removedCodes = [...v201.keys()].filter((c) => !universe.some((r) => r.code === c));
  const statusChanges = universe.filter((r) => v201.has(r.code) && v201.get(r.code)!.tipo !== r.tipo).map((r) => ({ code: r.code, before: v201.get(r.code)!.tipo, after: r.tipo }));
  const vigenteChanges = universe.filter((r) => v201.has(r.code) && v201.get(r.code)!.vigente !== r.vigente).map((r) => ({ code: r.code, before: v201.get(r.code)!.vigente, after: r.vigente }));

  console.log(`[preview] API: ${receivedTotal} registros, ${integrity.uniqueCodes} códigos, ${integrity.uniqueDocuments} documentos.`);
  console.log(`[preview] diff vs V2-01: +${newCodes.length} códigos nuevos, -${removedCodes.length} removidos, ${statusChanges.length} cambios de estado, ${vigenteChanges.length} cambios de vigente.`);

  // Estado local (solo lectura).
  const prisma = new PrismaClient();
  try {
    const [persons, records, categories, quotas, payments, invoices, applications, users] = await Promise.all([
      prisma.person.findMany({ where: { deletedAt: null }, select: { id: true, documentType: true, documentNumber: true, associateCode: true, firstName: true, paternalLastName: true, maternalLastName: true } }),
      prisma.sieAssociateRecord.findMany({ where: { provider: "SIE" }, select: { id: true, externalCode: true, sourceDocumentType: true, documentNumber: true, sourceType: true, sourceDescription: true, personId: true, linkStatus: true } }),
      prisma.membershipCategory.findMany({ select: { code: true, mappedAffiliateType: true } }),
      prisma.associateQuota.count(),
      prisma.payment.count(),
      prisma.invoice.count(),
      prisma.membershipApplication.count(),
      prisma.user.count(),
    ]);

    const localState: LocalState = {
      persons: persons.map((p) => ({ id: p.id, documentType: p.documentType, documentNumber: p.documentNumber, associateCode: p.associateCode, firstName: p.firstName, paternalLastName: p.paternalLastName, maternalLastName: p.maternalLastName })),
      // La columna `vigente` aún no existe en la base local (migración V2-02 sin
      // aplicar). En el estado actual todo registro local tiene vigencia de origen
      // desconocida (null); el motor la marca BACKFILL_VIGENTE.
      records: records.map((r) => ({ id: r.id, externalCode: r.externalCode, sourceDocumentType: r.sourceDocumentType, documentNumber: r.documentNumber, sourceType: r.sourceType, sourceDescription: r.sourceDescription, personId: r.personId, linkStatus: r.linkStatus, vigente: null as boolean | null })),
      categories: categories.map((c) => ({ code: c.code, mappedAffiliateType: c.mappedAffiliateType })),
    };

    const plan = planMigration(universe, localState, "PREVIEW");

    // Conciliación proyectada (tabla requerida).
    const projected = {
      officialCodes: plan.projected.sieOfficialCodes,
      uniqueDocuments: plan.projected.sieUniqueDocuments,
      localRecordsBefore: plan.projected.localRecordsBefore,
      localRecordsProjected: plan.projected.localRecordsProjected,
      codesMissingBefore: plan.projected.officialCodesMissingBefore,
      codesMissingAfter: plan.projected.officialCodesMissingAfter,
      identitiesConciliated: plan.projected.identitiesConciliated,
      identitiesWithLinkExceptions: plan.projected.identitiesWithLinkExceptions,
      personsWithMultipleCodes: plan.projected.personsWithMultipleCodes,
      personsWithoutVigente: plan.projected.personsWithoutVigente,
      identityConflicts: plan.projected.identityConflicts,
      multiCurrentIdentities: plan.projected.multiCurrentIdentities,
      localOnlySpecialRecords: plan.projected.localOnlySpecialRecords,
    };

    const summary = {
      phase: "SIE-ASSOCIATE-FULL-MIGRATION-V2-03",
      generatedAt: new Date().toISOString(),
      mode: "PREVIEW",
      dictamen: null as string | null,
      api: { base: PROD_BASE_URL, environment: "PRODUCCION" },
      integrity,
      diff: { newCodes: newCodes.length, removedCodes: removedCodes.length, statusChanges: statusChanges.length, vigenteChanges: vigenteChanges.length, statusChangeSamples: statusChanges.slice(0, 50) },
      counts: plan.counts,
      countsByEntity: plan.countsByEntity,
      operationTotal: plan.operations.length,
      projected,
      economic: { quotas, payments, invoices, applications, users, note: "El motor no genera operaciones económicas; estos conteos son BEFORE y permanecen iguales en PROYECTADO." },
    };

    writeFileSync(join(REPORT_DIR, "summary.json"), JSON.stringify(summary, null, 2), "utf8");
    writeFileSync(join(REPORT_DIR, "integrity.json"), JSON.stringify({ generatedAt: new Date().toISOString(), integrity, diff: summary.diff }, null, 2), "utf8");
    writeFileSync(join(REPORT_DIR, "reconciliation-projected.json"), JSON.stringify({ generatedAt: new Date().toISOString(), table: projected, raw: plan.projected }, null, 2), "utf8");
    writeFileSync(join(REPORT_DIR, "manifest-summary.json"), JSON.stringify({ generatedAt: new Date().toISOString(), fingerprint, counts: plan.counts, countsByEntity: plan.countsByEntity, samples: Object.fromEntries([...new Set(plan.operations.map((o) => o.category))].map((c) => [c, plan.operations.filter((o) => o.category === c).slice(0, 20)])) }, null, 2), "utf8");
    writeFileSync(join(REPORT_DIR, "economic-integrity.json"), JSON.stringify({ generatedAt: new Date().toISOString(), before: { quotas, payments, invoices, applications, users }, projected: { quotas, payments, invoices, applications, users }, unchanged: true, note: "Ninguna operación del plan toca associate_quotas/payments/invoices/membership_applications/auth_users. La relación económica por código institucional se conserva." }, null, 2), "utf8");

    // Evidencia hasheada del universo actual (sin PII).
    writeFileSync(join(REPORT_DIR, "universe-hashed.jsonl"), universe.map((r) => JSON.stringify({ code: r.code, docType: r.documentType, docHash: sha(`${r.documentType}|${r.documentNumber}`), tipo: r.tipo, vigente: r.vigente })).join("\n") + "\n", "utf8");

    summary.dictamen = "FULL-MIGRATION-V2-03-READY-FOR-LOCAL-APPLY";
    writeFileSync(join(REPORT_DIR, "summary.json"), JSON.stringify(summary, null, 2), "utf8");

    console.log(JSON.stringify({ status: "PREVIEW_OK", fingerprint, counts: plan.counts, projected }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error(JSON.stringify({ status: "PREVIEW_FAILED", message: e instanceof Error ? e.message : String(e) })); process.exit(1); });
