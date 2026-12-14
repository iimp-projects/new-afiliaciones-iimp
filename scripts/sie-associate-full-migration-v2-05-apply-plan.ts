/**
 * SIE-ASSOCIATE-FULL-MIGRATION-V2-05-APPLY — Genera el SQL del APPLY QA.
 *
 * Extrae SIE PROD, carga el estado QA (TSV), clasifica con el motor (normalización
 * documental) y genera un script SQL idempotente para ejecutar en QA vía psql.
 * READ-ONLY respecto a QA: solo genera el script SQL (no lo ejecuta aquí).
 */
import "dotenv/config";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { mapSieDocumentType } from "../modules/afiliaciones/associates-integration/Mappers/SieAssociateListMapper";
import { normalizeDocumentIdentity } from "../modules/afiliaciones/associates-integration/Services/SieAssociateMigrationEngine";

const PROD_BASE_URL = "https://secure2.iimp.org:8443/servicio-eventos/api";
const PAGE_SIZE = 500;
const REPORT_DIR = join(process.cwd(), "reports", "sie-associate-full-migration-v2-05");
const QA_RECORDS = "C:\\Users\\maxic\\AppData\\Local\\Temp\\opencode\\qa_records.tsv";
const QA_PERSONS = "C:\\Users\\maxic\\AppData\\Local\\Temp\\opencode\\qa_persons.tsv";

const CATEGORY_ID: Record<string, number> = { A: 1, E: 2, X: 3, R: 4, U: 5, F: 6, V: 7, H: 8, T: 9 };

type Universe = { documentType: string; documentNumber: string; code: string; tipo: string; tipoDescripcion: string | null; vigente: boolean; nombres: string | null; apellidoPaterno: string | null; apellidoMaterno: string | null };

function text(v: unknown): string { return typeof v === "string" ? v.trim() : ""; }
function sleep(ms: number): Promise<void> { return new Promise((r) => setTimeout(r, ms)); }
function identityKey(dt: string, dn: string): string { return `${dt}|${normalizeDocumentIdentity(dt, dn)}`; }
function sqlStr(v: string | null): string { return v == null || v === "" ? "NULL" : `'${v.replace(/'/g, "''")}'`; }

async function login(u: string, p: string): Promise<string> {
  const res = await fetch(`${PROD_BASE_URL}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ usuario: u, clave: p }) });
  if (!res.ok) throw new Error(`LOGIN_FAILED ${res.status}`);
  return ((await res.json()) as { token: string }).token;
}
async function fetchPage(token: string, page: number): Promise<{ totalPaginas: number; rows: Record<string, unknown>[] }> {
  for (let a = 0; a < 8; a += 1) {
    const res = await fetch(`${PROD_BASE_URL}/ventas/asociados/lista`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ Pagina: page, TamanioPagina: PAGE_SIZE }) });
    if (res.status === 429) { const ra = Number(res.headers.get("retry-after")); await sleep(Number.isFinite(ra) && ra > 0 ? ra * 1000 : Math.min(60_000, 2_000 * 2 ** a)); continue; }
    if (!res.ok) throw new Error(`PAGE_${page}_HTTP_${res.status}`);
    const b = (await res.json()) as { TotalPaginas?: number; Asociados?: Record<string, unknown>[] };
    return { totalPaginas: typeof b.TotalPaginas === "number" ? b.TotalPaginas : -1, rows: b.Asociados ?? [] };
  }
  throw new Error(`PAGE_${page}_RATE_LIMITED`);
}
async function extract(): Promise<Universe[]> {
  const u = process.env.ASSOCIATES_API_USER ?? ""; const p = process.env.ASSOCIATES_API_PASSWORD ?? "";
  const token = await login(u, p);
  const first = await fetchPage(token, 1);
  const out: Universe[] = [];
  const collect = (rows: Record<string, unknown>[]): Universe[] => rows.map((raw) => ({
    documentType: text(raw.TipoDocumento), documentNumber: text(raw.NumDocumento), code: text(raw.Codigo),
    tipo: text(raw.Tipo), tipoDescripcion: text(raw.TipoDescripcion) || null, vigente: raw.Vigente === true,
    nombres: text(raw.Nombres) || null, apellidoPaterno: text(raw.ApellidoPaterno) || null, apellidoMaterno: text(raw.ApellidoMaterno) || null,
  }));
  out.push(...collect(first.rows));
  for (let pg = 2; pg <= first.totalPaginas; pg += 1) { await sleep(1100); out.push(...collect((await fetchPage(token, pg)).rows)); }
  return out;
}

function loadTsv(path: string): string[][] {
  return readFileSync(path, "utf8").split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split("|"));
}

async function main(): Promise<void> {
  mkdirSync(REPORT_DIR, { recursive: true });
  console.log("[apply-plan] Extrayendo SIE PROD...");
  const universe = await extract();

  console.log("[apply-plan] Cargando estado QA...");
  const records = loadTsv(QA_RECORDS);   // external_code|source_type|source_document_type|document_number|person_id|link_status
  const persons = loadTsv(QA_PERSONS);   // id|document_type|document_number

  const recordByCode = new Map(records.map((r) => [r[0], r]));
  const personByIdentity = new Map<string, number[]>();
  for (const p of persons) {
    const id = Number(p[0]); const dt = p[1]; const dn = p[2] ?? "";
    const key = identityKey(dt, dn);
    const list = personByIdentity.get(key) ?? [];
    list.push(id);
    personByIdentity.set(key, list);
  }

  const identities = new Map<string, Universe[]>();
  for (const r of universe) {
    const k = identityKey(r.documentType, r.documentNumber);
    const l = identities.get(k) ?? [];
    l.push(r);
    identities.set(k, l);
  }

  const insertPersons: string[] = [];
  const insertRecords: string[] = [];
  const updates: string[] = [];
  const isolated: Array<{ category: string; code: string; reason: string }> = [];
  let insertedPersons = 0;
  let insertedRecords = 0;
  let linkedPersons = 0;
  let updatedStatus = 0;
  let updatedDocType = 0;
  let backfilledVigente = 0;

  const seenNewPersons = new Set<string>(); // docType|docNum de personas ya insertadas

  for (const [, group] of identities) {
    const enumType = mapSieDocumentType(group[0].documentType);
    if (!enumType) { for (const r of group) isolated.push({ category: "REQUIRES_MANUAL_REVIEW", code: r.code, reason: `Tipo documental ${r.documentType}` }); continue; }
    const candidates = personByIdentity.get(identityKey(enumType, group[0].documentNumber)) ?? [];
    if (candidates.length > 1) { for (const r of group) isolated.push({ category: "IDENTITY_CONFLICT", code: r.code, reason: "Documento ambiguo" }); continue; }
    const personId = candidates[0] ?? null;

    const vigenteCodes = group.filter((r) => r.vigente).map((r) => r.code);
    const multiCurrent = vigenteCodes.length > 1;
    const principal = multiCurrent ? vigenteCodes.sort((a, b) => Number(b) - Number(a))[0] : null;

    if (!personId) {
      const anyLocal = group.some((r) => recordByCode.has(r.code));
      if (anyLocal) { for (const r of group) isolated.push({ category: "REQUIRES_MANUAL_REVIEW", code: r.code, reason: "Registro local sin identidad" }); continue; }
      const first = group[0];
      const docKey = `${enumType}|${first.documentNumber}`;
      if (!seenNewPersons.has(docKey)) {
        insertPersons.push(`INSERT INTO persons (document_type, document_number, first_name, paternal_last_name, maternal_last_name, created_at, updated_at) VALUES (${sqlStr(enumType)}, ${sqlStr(first.documentNumber)}, ${sqlStr(first.nombres ?? "—")}, ${sqlStr(first.apellidoPaterno ?? "—")}, ${sqlStr(first.apellidoMaterno)}, NOW(), NOW());`);
        seenNewPersons.add(docKey);
        insertedPersons += 1;
      }
    }

    for (const r of group) {
      const local = recordByCode.get(r.code);
      const exception = multiCurrent && r.vigente ? (r.code === principal ? "MULTIPLE_CURRENT_CODES" : "PRESERVE_HISTORICAL_CODE") : null;

      if (!local) {
        const catId = CATEGORY_ID[r.tipo];
        const personRef = personId != null ? String(personId) : `(SELECT id FROM persons WHERE document_type=${sqlStr(enumType)} AND document_number=${sqlStr(r.documentNumber)} LIMIT 1)`;
        insertRecords.push(`INSERT INTO sie_associate_records (provider, external_code, source_document_type, document_number, source_type, source_description, person_id, category_id, link_status, origin, vigente, last_synced_at, created_at, updated_at) VALUES ('SIE', ${sqlStr(r.code)}, ${sqlStr(r.documentType)}, ${sqlStr(r.documentNumber)}, ${sqlStr(r.tipo)}, ${sqlStr(r.tipoDescripcion)}, ${personRef}, ${catId ?? "NULL"}, 'LINKED', 'SIE_MIGRATED', ${r.vigente ? "TRUE" : "FALSE"}, NOW(), NOW(), NOW());`);
        insertedRecords += 1;
        if (exception) isolated.push({ category: exception, code: r.code, reason: "Multi-vigente" });
        continue;
      }

      const localPerson = local[4] ? Number(local[4]) : null;
      if (localPerson == null && personId != null) {
        updates.push(`UPDATE sie_associate_records SET person_id = ${personId}, link_status = 'LINKED', updated_at = NOW() WHERE external_code = ${sqlStr(r.code)};`);
        linkedPersons += 1;
        local[4] = String(personId);
        local[5] = "LINKED";
      } else if (localPerson != null && personId != null && localPerson !== personId) {
        isolated.push({ category: "IDENTITY_CONFLICT", code: r.code, reason: "Código vinculado a otra persona" });
        continue;
      }
      if (local[5] === "CONFLICT") { isolated.push({ category: "IDENTITY_CONFLICT", code: r.code, reason: "CONFLICT" }); continue; }

      const sets: string[] = [];
      if (local[2] !== r.documentType) { sets.push(`source_document_type = ${sqlStr(r.documentType)}`); sets.push(`document_number = ${sqlStr(r.documentNumber)}`); updatedDocType += 1; }
      if (local[1] !== r.tipo) { sets.push(`source_type = ${sqlStr(r.tipo)}`); sets.push(`source_description = ${sqlStr(r.tipoDescripcion)}`); updatedStatus += 1; }
      sets.push(`vigente = ${r.vigente ? "TRUE" : "FALSE"}`);
      backfilledVigente += 1;
      sets.push("last_synced_at = NOW()");
      updates.push(`UPDATE sie_associate_records SET ${sets.join(", ")}, updated_at = NOW() WHERE external_code = ${sqlStr(r.code)};`);

      if (exception) isolated.push({ category: exception, code: r.code, reason: "Multi-vigente" });
    }
  }

  const sql = [
    "-- SIE-ASSOCIATE-FULL-MIGRATION-V2-05-APPLY (QA)",
    "BEGIN;",
    "",
    "-- 1) Nuevas personas",
    ...insertPersons,
    "",
    "-- 2) Nuevos códigos institucionales",
    ...insertRecords,
    "",
    "-- 3) Actualizaciones (estado/documento/vigencia) y vinculaciones",
    ...updates,
    "",
    "COMMIT;",
  ].join("\n");

  writeFileSync(join(REPORT_DIR, "qa-apply.sql"), sql, "utf8");

  const summary = {
    generatedAt: new Date().toISOString(),
    insertedPersons,
    insertedRecords,
    linkedPersons,
    updatedDocType,
    updatedStatus,
    backfilledVigente,
    isolatedCount: isolated.length,
    isolatedByCategory: isolated.reduce<Record<string, number>>((m, i) => { m[i.category] = (m[i.category] ?? 0) + 1; return m; }, {}),
    isolatedSamples: isolated.slice(0, 20),
  };
  writeFileSync(join(REPORT_DIR, "qa-apply-plan.json"), JSON.stringify(summary, null, 2), "utf8");
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((e) => { console.error(JSON.stringify({ status: "FAILED", message: e instanceof Error ? e.message : String(e) })); process.exit(1); });
