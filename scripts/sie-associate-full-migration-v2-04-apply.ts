/**
 * SIE-ASSOCIATE-FULL-MIGRATION-V2-04 — APPLY LOCAL (operaciones seguras).
 *
 * Ejecuta la migración de registros institucionales en LOCAL, con transacciones,
 * precondiciones y auditoría. Aísla UPDATE_PRINCIPAL_CODE / CLEAR_PRINCIPAL_CODE
 * (referenciales) y las excepciones institucionales.
 *
 * NO escribe en SIE, NO migra economía, NO envía correos, NO revoca Wallet.
 */
import "dotenv/config";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient, SieLinkStatus, type Prisma } from "@prisma/client";
import { mapSieDocumentType } from "../modules/afiliaciones/associates-integration/Mappers/SieAssociateListMapper";

const PROD_BASE_URL = "https://secure2.iimp.org:8443/servicio-eventos/api";
const PAGE_SIZE = 500;
const REQUEST_GAP_MS = 1_200;
const REPORT_DIR = join(process.cwd(), "reports", "sie-associate-full-migration-v2-04");
const APPLY_BATCH_SIZE = 100;
const V2_03_FINGERPRINT = "baea666a215d8e9635c8fc6b788b310dd9d1f72080969631b3cd80cc4937d03b";

type Universe = {
  documentType: string;
  documentNumber: string;
  code: string;
  tipo: string;
  tipoDescripcion: string | null;
  vigente: boolean;
  nombres: string | null;
  apellidoPaterno: string | null;
  apellidoMaterno: string | null;
};

function text(v: unknown): string { return typeof v === "string" ? v.trim() : ""; }
function sleep(ms: number): Promise<void> { return new Promise((r) => setTimeout(r, ms)); }
function sha(value: string): string { return createHash("sha256").update(value).digest("hex"); }
function normalizeDocument(value: string): string { return value.toUpperCase().replace(/[^A-Z0-9]/g, ""); }
function identityKey(dt: string, dn: string): string { return `${dt}|${normalizeDocument(dn)}`; }

async function login(user: string, pass: string): Promise<string> {
  const res = await fetch(`${PROD_BASE_URL}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ usuario: user, clave: pass }) });
  if (!res.ok) throw new Error(`LOGIN_FAILED ${res.status}`);
  const body = (await res.json()) as { token?: string };
  if (!body.token) throw new Error("LOGIN_NO_TOKEN");
  return body.token;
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

async function extract(): Promise<Universe[]> {
  const user = process.env.ASSOCIATES_API_USER ?? "";
  const pass = process.env.ASSOCIATES_API_PASSWORD ?? "";
  if (!user || !pass) throw new Error("Faltan credenciales ASSOCIATES_API_*.");
  const token = await login(user, pass);
  const first = await fetchPage(token, 1);
  const out: Universe[] = [];
  const collect = (rows: Record<string, unknown>[]): Universe[] => rows.map((raw) => ({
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

function fingerprint(universe: Universe[]): string {
  return sha(universe.map((r) => `${identityKey(r.documentType, r.documentNumber)}|${r.code}|${r.tipo}|${r.vigente ? "1" : "0"}`).sort().join("\n"));
}

async function main(): Promise<void> {
  mkdirSync(REPORT_DIR, { recursive: true });
  const host = (() => { try { return new URL(process.env.DATABASE_URL ?? "").hostname; } catch { return ""; } })();
  if (host !== "localhost" && host !== "127.0.0.1") throw new Error(`APPLY_GUARD: ambiente no LOCAL (${host}).`);

  console.log("[apply] Extrayendo universo PROD...");
  const universe = await extract();
  const fp = fingerprint(universe);
  if (fp !== V2_03_FINGERPRINT) throw new Error(`APPLY_GUARD: manifiesto desactualizado (huella ${fp} != V2-03 ${V2_03_FINGERPRINT}).`);

  const prisma = new PrismaClient();
  const runId = `SIE-V2-04-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  const results = {
    runId,
    generatedAt: new Date().toISOString(),
    fingerprint: fp,
    insertedPersons: 0,
    insertedRecords: 0,
    linkedPersons: 0,
    updatedDocumentType: 0,
    updatedStatus: 0,
    backfilledVigente: 0,
    isolated: [] as Array<{ category: string; code: string; reason: string }>,
    errors: [] as Array<{ code: string; message: string }>,
  };

  try {
    const [persons, records, categories] = await Promise.all([
      prisma.person.findMany({ where: { deletedAt: null }, select: { id: true, documentType: true, documentNumber: true } }),
      prisma.sieAssociateRecord.findMany({ where: { provider: "SIE" }, select: { id: true, externalCode: true, sourceDocumentType: true, documentNumber: true, sourceType: true, sourceDescription: true, personId: true, linkStatus: true, vigente: true } }),
      prisma.membershipCategory.findMany({ select: { id: true, code: true } }),
    ]);

    const personByIdentity = new Map<string, Array<{ id: number }>>();
    for (const p of persons) {
      const k = identityKey(p.documentType, p.documentNumber);
      const l = personByIdentity.get(k) ?? [];
      l.push({ id: p.id });
      personByIdentity.set(k, l);
    }
    const recordByCode = new Map(records.map((r) => [r.externalCode, r]));
    const categoryByCode = new Map(categories.map((c) => [c.code, c.id]));

    const identities = new Map<string, Universe[]>();
    for (const r of universe) {
      const k = identityKey(r.documentType, r.documentNumber);
      const l = identities.get(k) ?? [];
      l.push(r);
      identities.set(k, l);
    }

    const identityList = [...identities.entries()];

    for (let start = 0; start < identityList.length; start += APPLY_BATCH_SIZE) {
      const batch = identityList.slice(start, start + APPLY_BATCH_SIZE);
      await prisma.$transaction(async (tx) => {
        for (const [, group] of batch) {
          const enumType = mapSieDocumentType(group[0].documentType);
          if (!enumType) {
            for (const r of group) results.isolated.push({ category: "REQUIRES_MANUAL_REVIEW", code: r.code, reason: `Tipo documental ${r.documentType} sin equivalente.` });
            continue;
          }
          const candidates = personByIdentity.get(identityKey(enumType, group[0].documentNumber)) ?? [];
          if (candidates.length > 1) {
            for (const r of group) results.isolated.push({ category: "IDENTITY_CONFLICT", code: r.code, reason: "Documento ambiguo (varias personas locales)." });
            continue;
          }
          let personId = candidates.length === 1 ? candidates[0].id : null;

          const vigenteCodes = group.filter((r) => r.vigente).map((r) => r.code);
          const multipleCurrent = vigenteCodes.length > 1;
          const principalCode = multipleCurrent ? vigenteCodes.sort((a, b) => Number(b) - Number(a))[0] : null;

          // Crear persona si no hay persona local y ningún código tiene registro local.
          if (!personId) {
            const anyLocalRecord = group.some((r) => recordByCode.has(r.code));
            if (anyLocalRecord) {
              for (const r of group) results.isolated.push({ category: "REQUIRES_MANUAL_REVIEW", code: r.code, reason: "Registro local sin identidad documental resuelta." });
              continue;
            }
            const first = group[0];
            const created = await tx.person.create({
              data: {
                documentType: enumType,
                documentNumber: first.documentNumber,
                firstName: first.nombres ?? "—",
                paternalLastName: first.apellidoPaterno ?? "—",
                maternalLastName: first.apellidoMaterno,
              },
              select: { id: true },
            });
            personId = created.id;
            results.insertedPersons += 1;
            await tx.auditLog.create({ data: { traceId: runId, action: "SIE_V2_04_INSERT_PERSON", entity: "Person", entityId: String(created.id), newValues: { code: first.code, docType: first.documentType } } });
          }

          for (const r of group) {
            const localRecord = recordByCode.get(r.code) ?? null;
            const exception = multipleCurrent && r.vigente
              ? (r.code === principalCode ? "MULTIPLE_CURRENT_CODES" : "PRESERVE_HISTORICAL_CODE")
              : null;

            if (!localRecord) {
              const categoryId = categoryByCode.get(r.tipo) ?? null;
              const rec = await tx.sieAssociateRecord.create({
                data: {
                  provider: "SIE",
                  externalCode: r.code,
                  sourceDocumentType: r.documentType,
                  documentNumber: r.documentNumber,
                  sourceType: r.tipo,
                  sourceDescription: r.tipoDescripcion,
                  personId,
                  categoryId,
                  linkStatus: SieLinkStatus.LINKED,
                  vigente: r.vigente,
                  lastSyncedAt: new Date(),
                },
                select: { id: true },
              });
              results.insertedRecords += 1;
              await tx.auditLog.create({ data: { traceId: runId, action: "SIE_V2_04_INSERT_ASSOCIATE_CODE", entity: "SieAssociateRecord", entityId: r.code, newValues: { id: rec.id, personId } } });
              recordByCode.set(r.code, { id: rec.id, externalCode: r.code, sourceDocumentType: r.documentType, documentNumber: r.documentNumber, sourceType: r.tipo, sourceDescription: r.tipoDescripcion, personId, linkStatus: "LINKED", vigente: r.vigente });
              if (exception) results.isolated.push({ category: exception, code: r.code, reason: "Multi-vigente; vigencias de origen preservadas." });
              continue;
            }

            if (localRecord.personId == null) {
              await tx.sieAssociateRecord.update({ where: { id: localRecord.id }, data: { personId, linkStatus: SieLinkStatus.LINKED } });
              results.linkedPersons += 1;
              await tx.auditLog.create({ data: { traceId: runId, action: "SIE_V2_04_LINK_PERSON", entity: "SieAssociateRecord", entityId: r.code, oldValues: { personId: null }, newValues: { personId } } });
              localRecord.personId = personId;
              localRecord.linkStatus = "LINKED";
            } else if (localRecord.personId !== personId) {
              results.isolated.push({ category: "IDENTITY_CONFLICT", code: r.code, reason: "Código vinculado a otra persona." });
              continue;
            }
            if (localRecord.linkStatus === "CONFLICT") {
              results.isolated.push({ category: "IDENTITY_CONFLICT", code: r.code, reason: "Registro en CONFLICT." });
              continue;
            }

            const data: Prisma.SieAssociateRecordUpdateInput = {};
            if (localRecord.sourceDocumentType !== r.documentType) { data.sourceDocumentType = r.documentType; data.documentNumber = r.documentNumber; results.updatedDocumentType += 1; }
            if (localRecord.sourceType !== r.tipo) { data.sourceType = r.tipo; data.sourceDescription = r.tipoDescripcion; results.updatedStatus += 1; }
            if (localRecord.vigente == null) { data.vigente = r.vigente; results.backfilledVigente += 1; }
            if (Object.keys(data).length > 0) {
              data.lastSyncedAt = new Date();
              await tx.sieAssociateRecord.update({ where: { id: localRecord.id }, data });
              const auditNew: Record<string, string | boolean | null> = {};
              if (data.sourceDocumentType !== undefined) auditNew.sourceDocumentType = r.documentType;
              if (data.sourceType !== undefined) auditNew.sourceType = r.tipo;
              if (data.vigente !== undefined) auditNew.vigente = r.vigente;
              await tx.auditLog.create({ data: { traceId: runId, action: "SIE_V2_04_UPDATE_RECORD", entity: "SieAssociateRecord", entityId: r.code, oldValues: { sourceDocumentType: localRecord.sourceDocumentType, sourceType: localRecord.sourceType, vigente: localRecord.vigente }, newValues: auditNew } });
              if (data.sourceDocumentType !== undefined) localRecord.sourceDocumentType = r.documentType;
              if (data.sourceType !== undefined) localRecord.sourceType = r.tipo;
              if (data.vigente !== undefined) localRecord.vigente = r.vigente;
            }
            if (exception) results.isolated.push({ category: exception, code: r.code, reason: "Multi-vigente; vigencias de origen preservadas." });
          }
        }
      }, { timeout: 120_000 });
      console.log(`[apply] lote ${Math.floor(start / APPLY_BATCH_SIZE) + 1}/${Math.ceil(identityList.length / APPLY_BATCH_SIZE)}: ${results.insertedPersons} personas, ${results.insertedRecords} códigos, ${results.backfilledVigente} backfill.`);
    }

    const summary = {
      ...results,
      isolatedCount: results.isolated.length,
      isolatedByCategory: results.isolated.reduce<Record<string, number>>((m, i) => { m[i.category] = (m[i.category] ?? 0) + 1; return m; }, {}),
    };
    writeFileSync(join(REPORT_DIR, "apply-results.json"), JSON.stringify(summary, null, 2), "utf8");
    console.log(JSON.stringify({ status: "APPLY_OK", ...summary }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error(JSON.stringify({ status: "APPLY_FAILED", message: e instanceof Error ? e.message : String(e) })); process.exit(1); });
