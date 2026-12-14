/**
 * SIE-ASSOCIATE-FULL-MIGRATION-V2-04 — Finalización: backfill de excepciones,
 * VERIFY por conjuntos exactos, idempotencia real y comparación económica.
 */
import "dotenv/config";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { planMigration, universeFingerprint, type LocalState, type UniverseAssociate } from "../modules/afiliaciones/associates-integration/Services/SieAssociateMigrationEngine";

const PROD_BASE_URL = "https://secure2.iimp.org:8443/servicio-eventos/api";
const PAGE_SIZE = 500;
const REQUEST_GAP_MS = 1_200;
const REPORT_DIR = join(process.cwd(), "reports", "sie-associate-full-migration-v2-04");
const V2_03_FINGERPRINT = "baea666a215d8e9635c8fc6b788b310dd9d1f72080969631b3cd80cc4937d03b";

function text(v: unknown): string { return typeof v === "string" ? v.trim() : ""; }
function sleep(ms: number): Promise<void> { return new Promise((r) => setTimeout(r, ms)); }

async function login(user: string, pass: string): Promise<string> {
  const res = await fetch(`${PROD_BASE_URL}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ usuario: user, clave: pass }) });
  if (!res.ok) throw new Error(`LOGIN_FAILED ${res.status}`);
  return ((await res.json()) as { token: string }).token;
}

async function fetchPage(token: string, page: number): Promise<{ totalPaginas: number; rows: Record<string, unknown>[] }> {
  for (let a = 0; a < 8; a += 1) {
    const res = await fetch(`${PROD_BASE_URL}/ventas/asociados/lista`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ Pagina: page, TamanioPagina: PAGE_SIZE }) });
    if (res.status === 429) { const ra = Number(res.headers.get("retry-after")); await sleep(Number.isFinite(ra) && ra > 0 ? ra * 1000 : Math.min(60_000, 2_000 * 2 ** a)); continue; }
    if (!res.ok) throw new Error(`PAGE_${page}_HTTP_${res.status}`);
    const body = (await res.json()) as { TotalPaginas?: number; Asociados?: Record<string, unknown>[] };
    if (!Array.isArray(body.Asociados)) throw new Error(`PAGE_${page}_INVALID`);
    return { totalPaginas: typeof body.TotalPaginas === "number" ? body.TotalPaginas : -1, rows: body.Asociados };
  }
  throw new Error(`PAGE_${page}_RATE_LIMITED`);
}

async function extract(): Promise<UniverseAssociate[]> {
  const user = process.env.ASSOCIATES_API_USER ?? "";
  const pass = process.env.ASSOCIATES_API_PASSWORD ?? "";
  const token = await login(user, pass);
  const first = await fetchPage(token, 1);
  const out: UniverseAssociate[] = [];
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
  out.push(...collect(first.rows));
  for (let p = 2; p <= first.totalPaginas; p += 1) { await sleep(REQUEST_GAP_MS); out.push(...collect((await fetchPage(token, p)).rows)); }
  return out;
}

const ISOLATED_CODES = ["03139", "03220", "05518", "05918", "07167", "07281", "08401"];

async function main(): Promise<void> {
  mkdirSync(REPORT_DIR, { recursive: true });
  console.log("[finalize] Extrayendo universo PROD (verificación post-APPLY)...");
  const universe = await extract();
  const fp = universeFingerprint(universe);
  const byCode = new Map(universe.map((r) => [r.code, r]));

  const prisma = new PrismaClient();
  try {
    // 1) Backfill de vigencia de origen para las excepciones aisladas (7 códigos).
    let backfilledIsolated = 0;
    for (const code of ISOLATED_CODES) {
      const u = byCode.get(code);
      if (!u) continue;
      const rec = await prisma.sieAssociateRecord.findUnique({ where: { externalCode: code }, select: { id: true, vigente: true } });
      if (rec && rec.vigente == null) {
        await prisma.sieAssociateRecord.update({ where: { id: rec.id }, data: { vigente: u.vigente, lastSyncedAt: new Date() } });
        backfilledIsolated += 1;
      }
    }

    // 2) Cargar estado local post-APPLY.
    const [records, persons, quotas, payments, invoices, applications, users] = await Promise.all([
      prisma.sieAssociateRecord.findMany({ where: { provider: "SIE" }, select: { id: true, externalCode: true, sourceDocumentType: true, documentNumber: true, sourceType: true, sourceDescription: true, personId: true, linkStatus: true, vigente: true } }),
      prisma.person.findMany({ where: { deletedAt: null }, select: { id: true, documentType: true, documentNumber: true, associateCode: true, firstName: true, paternalLastName: true, maternalLastName: true } }),
      prisma.associateQuota.count(),
      prisma.payment.count(),
      prisma.invoice.count(),
      prisma.membershipApplication.count(),
      prisma.user.count(),
    ]);

    const localState: LocalState = {
      persons: persons.map((p) => ({ id: p.id, documentType: p.documentType, documentNumber: p.documentNumber, associateCode: p.associateCode, firstName: p.firstName, paternalLastName: p.paternalLastName, maternalLastName: p.maternalLastName })),
      records: records.map((r) => ({ id: r.id, externalCode: r.externalCode, sourceDocumentType: r.sourceDocumentType, documentNumber: r.documentNumber, sourceType: r.sourceType, sourceDescription: r.sourceDescription, personId: r.personId, linkStatus: r.linkStatus, vigente: r.vigente })),
      categories: [{ code: "A", mappedAffiliateType: "ACTIVE" }],
    };

    // 3) Idempotencia: segundo plan sobre el estado post-APPLY.
    const plan = planMigration(universe, localState, "PREVIEW");
    const institutionalWrites = plan.counts.INSERT_PERSON + plan.counts.INSERT_ASSOCIATE_CODE + plan.counts.LINK_EXISTING_PERSON + plan.counts.UPDATE_DOCUMENT_TYPE + plan.counts.UPDATE_INSTITUTIONAL_STATUS + plan.counts.BACKFILL_VIGENTE;

    // 4) Conciliación por conjuntos exactos.
    const apiCodes = new Set(universe.map((r) => r.code));
    const localCodes = new Set(records.map((r) => r.externalCode));
    const intersection = [...apiCodes].filter((c) => localCodes.has(c));
    const sieMinusLocal = [...apiCodes].filter((c) => !localCodes.has(c));
    const localMinusSie = [...localCodes].filter((c) => !apiCodes.has(c));

    const reconciliation = {
      generatedAt: new Date().toISOString(),
      fingerprint: fp,
      fingerprintMatchesV203: fp === V2_03_FINGERPRINT,
      sieOfficialCodes: apiCodes.size,
      officialCodesPresent: intersection.length,
      missingCodes: sieMinusLocal.length,
      localSpecialRecords: localMinusSie,
      physicalRecords: records.length,
      vigenteDistribution: { true: records.filter((r) => r.vigente === true).length, false: records.filter((r) => r.vigente === false).length, null: records.filter((r) => r.vigente == null).length },
      backfilledIsolated,
      personsTotal: persons.length,
    };

    const idempotency = {
      generatedAt: new Date().toISOString(),
      institutionalWritesAfterApply: institutionalWrites,
      idempotent: institutionalWrites === 0,
      remainingCounts: {
        INSERT_PERSON: plan.counts.INSERT_PERSON,
        INSERT_ASSOCIATE_CODE: plan.counts.INSERT_ASSOCIATE_CODE,
        LINK_EXISTING_PERSON: plan.counts.LINK_EXISTING_PERSON,
        UPDATE_DOCUMENT_TYPE: plan.counts.UPDATE_DOCUMENT_TYPE,
        UPDATE_INSTITUTIONAL_STATUS: plan.counts.UPDATE_INSTITUTIONAL_STATUS,
        BACKFILL_VIGENTE: plan.counts.BACKFILL_VIGENTE,
        UPDATE_PRINCIPAL_CODE: plan.counts.UPDATE_PRINCIPAL_CODE,
        CLEAR_PRINCIPAL_CODE: plan.counts.CLEAR_PRINCIPAL_CODE,
        UPDATE_PERSONAL_DATA_SAFE: plan.counts.UPDATE_PERSONAL_DATA_SAFE,
        MATCH: plan.counts.MATCH,
        PRESERVE_LOCAL_DATA: plan.counts.PRESERVE_LOCAL_DATA,
        IDENTITY_CONFLICT: plan.counts.IDENTITY_CONFLICT,
        MULTIPLE_CURRENT_CODES: plan.counts.MULTIPLE_CURRENT_CODES,
        PRESERVE_HISTORICAL_CODE: plan.counts.PRESERVE_HISTORICAL_CODE,
        LOCAL_ONLY_RECORD: plan.counts.LOCAL_ONLY_RECORD,
        REQUIRES_MANUAL_REVIEW: plan.counts.REQUIRES_MANUAL_REVIEW,
      },
      note: "Las excepciones (IDENTITY_CONFLICT, MULTIPLE_CURRENT_CODES, REQUIRES_MANUAL_REVIEW) y las referenciales (UPDATE_PRINCIPAL_CODE, CLEAR_PRINCIPAL_CODE) permanecen sin escrituras automáticas.",
    };

    const before = { quotas: 90027, payments: 1529, invoices: 0, applications: 5428, users: 6612 };
    const after = { quotas, payments, invoices, applications, users };
    const economic = { generatedAt: new Date().toISOString(), before, after, unchanged: JSON.stringify(before) === JSON.stringify(after) };

    writeFileSync(join(REPORT_DIR, "reconciliation-final.json"), JSON.stringify(reconciliation, null, 2), "utf8");
    writeFileSync(join(REPORT_DIR, "idempotency.json"), JSON.stringify(idempotency, null, 2), "utf8");
    writeFileSync(join(REPORT_DIR, "economic-integrity.json"), JSON.stringify(economic, null, 2), "utf8");

    console.log(JSON.stringify({ status: "FINALIZE_OK", reconciliation, idempotency, economic }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error(JSON.stringify({ status: "FINALIZE_FAILED", message: e instanceof Error ? e.message : String(e) })); process.exit(1); });
