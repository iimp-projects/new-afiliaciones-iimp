/**
 * SIE-ASSOCIATE-FULL-MIGRATION-V2-06 — Verificación de colisiones CE/pasaporte.
 * READ-ONLY. Comprueba que la normalización documental no colapsa identidades distintas.
 */
import "dotenv/config";
import { normalizeDocumentIdentity } from "../modules/afiliaciones/associates-integration/Services/SieAssociateMigrationEngine";

const BASE = "https://secure2.iimp.org:8443/servicio-eventos/api";
const PAGE_SIZE = 500;
function text(v: unknown): string { return typeof v === "string" ? v.trim() : ""; }
function sleep(ms: number): Promise<void> { return new Promise((r) => setTimeout(r, ms)); }

async function login(u: string, p: string): Promise<string> {
  const res = await fetch(`${BASE}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ usuario: u, clave: p }) });
  if (!res.ok) throw new Error(`LOGIN_FAILED ${res.status}`);
  return ((await res.json()) as { token: string }).token;
}
async function page(token: string, n: number): Promise<{ totalPaginas: number; rows: Record<string, unknown>[] }> {
  for (let a = 0; a < 8; a += 1) {
    const res = await fetch(`${BASE}/ventas/asociados/lista`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ Pagina: n, TamanioPagina: PAGE_SIZE }) });
    if (res.status === 429) { const ra = Number(res.headers.get("retry-after")); await sleep(Number.isFinite(ra) && ra > 0 ? ra * 1000 : Math.min(60_000, 2_000 * 2 ** a)); continue; }
    if (!res.ok) throw new Error(`PAGE_${n}_HTTP_${res.status}`);
    const b = (await res.json()) as { TotalPaginas?: number; Asociados?: Record<string, unknown>[] };
    return { totalPaginas: typeof b.TotalPaginas === "number" ? b.TotalPaginas : -1, rows: b.Asociados ?? [] };
  }
  throw new Error(`PAGE_${n}_RATE_LIMITED`);
}

async function main(): Promise<void> {
  const u = process.env.ASSOCIATES_API_USER ?? ""; const p = process.env.ASSOCIATES_API_PASSWORD ?? "";
  const token = await login(u, p);
  const first = await page(token, 1);
  const docs = new Map<string, Set<string>>(); // docType -> Set<rawNumber>
  const collect = (rows: Record<string, unknown>[]) => {
    for (const r of rows) {
      const dt = text(r.TipoDocumento);
      if (dt !== "4" && dt !== "7") continue;
      const dn = text(r.NumDocumento);
      if (!dn) continue;
      const s = docs.get(dt) ?? new Set<string>();
      s.add(dn);
      docs.set(dt, s);
    }
  };
  collect(first.rows);
  for (let n = 2; n <= first.totalPaginas; n += 1) { await sleep(1100); collect((await page(token, n)).rows); }

  let collisions = 0;
  const samples: Array<{ docType: string; normalized: string; raw: string[] }> = [];
  for (const [dt, raws] of docs) {
    const byNorm = new Map<string, string[]>();
    for (const raw of raws) {
      const norm = normalizeDocumentIdentity(dt, raw);
      const l = byNorm.get(norm) ?? [];
      l.push(raw);
      byNorm.set(norm, l);
    }
    for (const [norm, list] of byNorm) {
      if (list.length > 1) {
        collisions += 1;
        samples.push({ docType: dt, normalized: norm, raw: list });
      }
    }
  }

  console.log(JSON.stringify({ ceRawUnique: docs.get("4")?.size ?? 0, passportRawUnique: docs.get("7")?.size ?? 0, collisions, samples: samples.slice(0, 20) }, null, 2));
}

main().catch((e) => { console.error(String(e)); process.exit(1); });
