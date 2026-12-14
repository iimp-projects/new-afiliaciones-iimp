/**
 * SIE-DIRECTORY-FINAL-RECONCILIATION-01 — Comparación exacta de códigos SIE vs PROD.
 * READ-ONLY. Extrae SIE, extrae códigos PROD y calcula faltantes/extra.
 */
import "dotenv/config";
import { writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const BASE = "https://secure2.iimp.org:8443/servicio-eventos/api";
const PAGE_SIZE = 500;
const SIE_CODES_FILE = "C:\\Users\\maxic\\AppData\\Local\\Temp\\opencode\\sie_codes_current.txt";
const PROD_CODES_FILE = "C:\\Users\\maxic\\AppData\\Local\\Temp\\opencode\\prod_codes_current.txt";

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
  const codes = new Set<string>();
  const collect = (rows: Record<string, unknown>[]) => { for (const r of rows) codes.add(text(r.Codigo)); };
  collect(first.rows);
  for (let n = 2; n <= first.totalPaginas; n += 1) { await sleep(1100); collect((await page(token, n)).rows); }
  writeFileSync(SIE_CODES_FILE, [...codes].sort().join("\n"), "utf8");

  const sie = new Set([...codes]);
  const prod = new Set(readFileSync(PROD_CODES_FILE, "utf8").split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
  const missing = [...sie].filter((c) => !prod.has(c));
  const extra = [...prod].filter((c) => !sie.has(c));
  console.log(JSON.stringify({ sie: sie.size, prod: prod.size, missing, extra }));
}

main().catch((e) => { console.error(String(e)); process.exit(1); });
