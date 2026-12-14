/**
 * SIE-ASSOCIATE-FULL-MIGRATION-V2-05 — Análisis de formato documental SIE (CE/pasaporte).
 * READ-ONLY. Determina la regla de normalización por tipo documental.
 */
import "dotenv/config";

const PROD_BASE_URL = "https://secure2.iimp.org:8443/servicio-eventos/api";
const PAGE_SIZE = 500;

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
    return { totalPaginas: typeof body.TotalPaginas === "number" ? body.TotalPaginas : -1, rows: body.Asociados ?? [] };
  }
  throw new Error(`PAGE_${page}_RATE_LIMITED`);
}

async function main(): Promise<void> {
  const user = process.env.ASSOCIATES_API_USER ?? "";
  const pass = process.env.ASSOCIATES_API_PASSWORD ?? "";
  const token = await login(user, pass);
  const first = await fetchPage(token, 1);
  const ce: string[] = [];
  const passNums: string[] = [];
  const collect = (rows: Record<string, unknown>[]) => {
    for (const r of rows) {
      const dt = text(r.TipoDocumento);
      const dn = text(r.NumDocumento);
      if (dt === "4") ce.push(dn);
      if (dt === "7") passNums.push(dn);
    }
  };
  collect(first.rows);
  for (let p = 2; p <= first.totalPaginas; p += 1) { await sleep(1100); collect((await fetchPage(token, p)).rows); }

  const lenDist = (arr: string[]) => {
    const m = new Map<number, number>();
    for (const s of arr) m.set(s.length, (m.get(s.length) ?? 0) + 1);
    return Object.fromEntries([...m.entries()].sort((a, b) => b[1] - a[1]));
  };

  console.log("CE count:", ce.length, "sample:", JSON.stringify(ce.slice(0, 10)));
  console.log("CE length dist:", JSON.stringify(lenDist(ce)));
  console.log("CE has leading zeros:", ce.filter((s) => s.startsWith("0")).length, "/", ce.length);
  console.log("PASS count:", passNums.length, "sample:", JSON.stringify(passNums.slice(0, 10)));
  console.log("PASS length dist:", JSON.stringify(lenDist(passNums)));
}

main().catch((e) => { console.error(String(e)); process.exit(1); });
