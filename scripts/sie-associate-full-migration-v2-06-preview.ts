/**
 * SIE-ASSOCIATE-FULL-MIGRATION-V2-06 — PREVIEW de migración PROD (read-only).
 *
 * Extrae SIE PROD, carga el estado PROD (TSV extraído en modo read-only) y ejecuta
 * el motor validado (normalización documental + conciliación) para producir el
 * manifiesto PROD. NO escribe en PROD ni en SIE.
 */
import "dotenv/config";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { planMigration, universeFingerprint, type LocalState, type UniverseAssociate } from "../modules/afiliaciones/associates-integration/Services/SieAssociateMigrationEngine";

const PROD_BASE_URL = "https://secure2.iimp.org:8443/servicio-eventos/api";
const PAGE_SIZE = 500;
const REPORT_DIR = join(process.cwd(), "reports", "sie-associate-full-migration-v2-06");
const PROD_RECORDS = "C:\\Users\\maxic\\AppData\\Local\\Temp\\opencode\\prod_records.tsv";
const PROD_PERSONS = "C:\\Users\\maxic\\AppData\\Local\\Temp\\opencode\\prod_persons.tsv";

function text(v: unknown): string { return typeof v === "string" ? v.trim() : ""; }
function sleep(ms: number): Promise<void> { return new Promise((r) => setTimeout(r, ms)); }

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
async function extract(): Promise<UniverseAssociate[]> {
  const u = process.env.ASSOCIATES_API_USER ?? ""; const p = process.env.ASSOCIATES_API_PASSWORD ?? "";
  const token = await login(u, p);
  const first = await fetchPage(token, 1);
  const out: UniverseAssociate[] = [];
  const collect = (rows: Record<string, unknown>[]): UniverseAssociate[] => rows.map((raw) => ({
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
  console.log("[prod-preview] Extrayendo SIE PROD...");
  const universe = await extract();
  const fingerprint = universeFingerprint(universe);

  console.log("[prod-preview] Cargando estado PROD...");
  const records = loadTsv(PROD_RECORDS);   // externalCode|sourceType|sourceDocumentType|documentNumber|personId|linkStatus
  const persons = loadTsv(PROD_PERSONS);   // id|documentType|documentNumber

  const localState: LocalState = {
    persons: persons.map((p) => ({ id: Number(p[0]), documentType: p[1], documentNumber: p[2] ?? "", associateCode: null, firstName: "", paternalLastName: "", maternalLastName: null })),
    records: records.map((r) => ({ id: 0, externalCode: r[0], sourceDocumentType: r[2] || null, documentNumber: r[3] || null, sourceType: r[1], sourceDescription: null, personId: r[4] ? Number(r[4]) : null, linkStatus: r[5] || "LINKED", vigente: null })),
    categories: [],
  };

  const plan = planMigration(universe, localState, "PREVIEW");

  const manifest = {
    generatedAt: new Date().toISOString(),
    fingerprint,
    universeTotal: universe.length,
    counts: plan.counts,
    countsByEntity: plan.countsByEntity,
    projected: plan.projected,
    isolatedSamples: plan.operations.filter((o) => !o.safe).slice(0, 30).map((o) => ({ category: o.category, code: o.code, docType: o.docType, reason: o.reason })),
  };

  writeFileSync(join(REPORT_DIR, "prod-manifest-summary.json"), JSON.stringify(manifest, null, 2), "utf8");
  console.log(JSON.stringify(manifest, null, 2));
}

main().catch((e) => { console.error(JSON.stringify({ status: "FAILED", message: e instanceof Error ? e.message : String(e) })); process.exit(1); });
