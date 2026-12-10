import "dotenv/config";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";

/**
 * SIE-QUOTAS-BULK-MIGRATION-V2 — FASE 02
 * Extraccion masiva por cursor del endpoint institucional V2 de cuotas.
 * Solo lectura. No reconstruye el cursor: reenvia el `siguienteCursor` opaco.
 *
 * Uso:
 *   npx tsx scripts/sie-quotas-bulk-v2-extract.ts --api=prod --max-pages=2
 *   npx tsx scripts/sie-quotas-bulk-v2-extract.ts --api=prod --resume
 */

type Args = { api: "prod" | "pruebas"; baseUrl: string | null; limit: number; resume: boolean; maxPages: number | null; out: string };

const PROD = "https://secure2.iimp.org:8443/servicio-eventos/api";
const PRUEBAS = "https://secure2.iimp.org:8443/servicio-eventos-pruebas/api";
const MIN_INTERVAL_MS = 1100; // ~54 req/min, margen bajo el limite de 60/min
const MAX_RETRIES = 4;

function parseArgs(argv: string[]): Args {
  const get = (k: string, d: string) => {
    const hit = argv.find((a) => a.startsWith(`--${k}=`));
    return hit ? hit.slice(k.length + 3) : d;
  };
  const api = (get("api", "prod") === "pruebas" ? "pruebas" : "prod") as "prod" | "pruebas";
  const baseUrlRaw = get("base-url", "").trim();
  if (baseUrlRaw && !/^https:\/\/.+\/api$/.test(baseUrlRaw)) throw new Error("--base-url debe ser una URL HTTPS terminada en /api.");
  const limit = Math.max(1, Math.min(1000, Number(get("limit", "1000")) || 1000));
  const maxPagesRaw = get("max-pages", "");
  return {
    api,
    baseUrl: baseUrlRaw || null,
    limit,
    resume: argv.includes("--resume"),
    maxPages: maxPagesRaw ? Number(maxPagesRaw) : null,
    out: get("out", join(process.cwd(), ".tmp", "sie-quotas-bulk-v2")),
  };
}

const args = parseArgs(process.argv.slice(2));
const BASE = args.baseUrl ?? (args.api === "prod" ? PROD : PRUEBAS);
const OUT = args.out;
const RAW_DIR = join(OUT, "raw-pages");
const STAGING = join(OUT, "staging.jsonl");
const KEYS = join(OUT, "source-keys.txt");
const CHECKPOINT = join(OUT, "extract-checkpoint.json");
const META = join(OUT, "extract-meta.json");
const LOCK = join(OUT, "extract.lock");

type Paginacion = { limite: number; devueltos: number; hayMas: boolean; siguienteCursor: string | null };
type Envelope = { status: boolean; sistemaOrigen?: string; versionContrato?: string; fechaConsulta?: string; paginacion?: Paginacion; cuotas?: any[]; message?: string };

type Checkpoint = {
  extractionId: string;
  api: string;
  baseUrl: string;
  limit: number;
  startedAt: string;
  updatedAt: string;
  nextCursor: string | null;
  pages: number;
  records: number;
  seenCursors: string[];
  pageHashes: string[];
  serverTimeFirst: string | null;
  serverTimeLast: string | null;
  done: boolean;
};

function log(msg: string) { console.log(msg); }
function sha256(s: string) { return createHash("sha256").update(s).digest("hex"); }
function sleep(ms: number) { return new Promise((r) => setTimeout(r, ms)); }

function acquireLock() {
  if (!args.resume && existsSync(LOCK)) {
    throw new Error(`Lock existente en ${LOCK}. Otra ejecucion puede estar activa. Use --resume solo si esta seguro.`);
  }
  writeFileSync(LOCK, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }), "utf8");
}
function releaseLock() { try { if (existsSync(LOCK)) unlinkSync(LOCK); } catch {} }

let token: string | null = null;
let tokenExpiresAt = 0;

async function login(): Promise<void> {
  const user = process.env.ASSOCIATES_API_USER;
  const clave = process.env.ASSOCIATES_API_PASSWORD;
  if (!user || !clave) throw new Error("Faltan ASSOCIATES_API_USER / ASSOCIATES_API_PASSWORD en el entorno.");
  const res = await fetchWithTimeout(`${BASE}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ usuario: user, clave }),
  });
  if (!res.ok) throw new Error(`Login HTTP ${res.status}`);
  const body: any = await res.json();
  if (typeof body?.token !== "string" || !body.token) throw new Error("Login sin token valido.");
  token = body.token;
  const ttl = Number(body.expiraEnSegundos) || 1800;
  tokenExpiresAt = Date.now() + ttl * 1000;
}

async function ensureToken() {
  if (!token || Date.now() > tokenExpiresAt - 60_000) await login();
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 30_000): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try { return await fetch(url, { ...init, signal: ctrl.signal }); }
  finally { clearTimeout(t); }
}

function buildUrl(cursor: string | null): string {
  const params = new URLSearchParams({ limit: String(args.limit) });
  if (cursor) params.set("cursor", cursor); // se reenvia tal cual, sin reconstruir
  return `${BASE}/integraciones/afi/v2/cuotas-socios/cuotas?${params.toString()}`;
}

function sourceKey(c: any): string {
  return `SIE|${String(c.orgCod ?? "").trim()}|${String(c.socCod ?? "").trim()}|${String(c.socPagIte ?? "").trim()}`;
}

function decodeCursor(cursor: string): string | null {
  try {
    const decoded = Buffer.from(cursor, "base64").toString("utf8");
    return /^v1\|[^|]+\|[^|]+\|\d+$/.test(decoded) ? decoded : null;
  } catch { return null; }
}

class ContractError extends Error {}
class FatalError extends Error {}

async function fetchPage(cursor: string | null): Promise<Envelope> {
  let attempt = 0;
  let lastErr = "";
  while (attempt <= MAX_RETRIES) {
    attempt += 1;
    await ensureToken();
    let res: Response;
    try {
      res = await fetchWithTimeout(buildUrl(cursor), { headers: { authorization: `Bearer ${token}` } });
    } catch (e) {
      lastErr = `transporte: ${(e as Error).name}`;
      if (attempt > MAX_RETRIES) throw new FatalError(`Reintentos agotados (${lastErr}) en cursor ${cursor ?? "<first>"}`);
      await sleep(backoff(attempt, undefined));
      continue;
    }

    if (res.status === 200) {
      let body: Envelope;
      try { body = (await res.json()) as Envelope; } catch { throw new ContractError("Respuesta 200 con JSON invalido."); }
      return body;
    }
    if (res.status === 400) {
      const txt = await res.text().catch(() => "");
      throw new FatalError(`HTTP 400 (detener y diagnosticar). cursor=${cursor ?? "<first>"} body=${txt.slice(0, 200)}`);
    }
    if (res.status === 401) {
      token = null; // renueva y repite exactamente la misma pagina
      if (attempt > MAX_RETRIES) throw new FatalError("HTTP 401 persistente tras renovar token.");
      await sleep(300);
      continue;
    }
    if (res.status === 403) throw new FatalError("HTTP 403: falta autorizacion o API deshabilitada. Detener extraccion.");
    if (res.status === 429) {
      const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
      if (attempt > MAX_RETRIES) throw new FatalError("HTTP 429 persistente.");
      await sleep(retryAfter ?? backoff(attempt, 429));
      continue;
    }
    if (res.status >= 500) {
      lastErr = `HTTP ${res.status}`;
      if (attempt > MAX_RETRIES) throw new FatalError(`HTTP ${res.status} persistente en cursor ${cursor ?? "<first>"}`);
      await sleep(backoff(attempt, res.status));
      continue;
    }
    throw new FatalError(`HTTP ${res.status} inesperado en cursor ${cursor ?? "<first>"}`);
  }
  throw new FatalError(`Sin respuesta valida (${lastErr})`);
}

function parseRetryAfter(h: string | null): number | null {
  if (!h) return null;
  const s = Number(h);
  if (Number.isFinite(s) && s >= 0) return Math.min(s * 1000, 60_000);
  const d = Date.parse(h);
  return Number.isNaN(d) ? null : Math.min(Math.max(0, d - Date.now()), 60_000);
}

function backoff(attempt: number, status?: number): number {
  const base = status === 429 ? 2000 : 500;
  const exp = base * 2 ** (attempt - 1);
  return Math.min(30_000, exp * (0.5 + Math.random() * 0.5));
}

function validateEnvelope(body: Envelope, cursor: string | null, seenCursors: Set<string>, pageHashes: Set<string>): { next: string | null; devueltos: number } {
  if (body.status !== true) throw new ContractError(`status!=true (message=${body.message ?? ""}) en cursor ${cursor ?? "<first>"}`);
  if (body.sistemaOrigen !== "SIE") throw new ContractError(`sistemaOrigen inesperado: ${body.sistemaOrigen}`);
  if (body.versionContrato !== "v2") throw new ContractError(`versionContrato inesperado: ${body.versionContrato}`);
  if (!body.paginacion || typeof body.paginacion !== "object") throw new ContractError("Falta paginacion.");
  if (!Array.isArray(body.cuotas)) throw new ContractError("Falta arreglo cuotas.");
  const p = body.paginacion;
  if (p.limite !== args.limit) throw new ContractError(`paginacion.limite=${p.limite} != solicitado ${args.limit}`);
  if (p.devueltos !== body.cuotas.length) throw new ContractError(`paginacion.devueltos=${p.devueltos} != registros=${body.cuotas.length}`);
  if (p.devueltos > args.limit) throw new ContractError(`devueltos ${p.devueltos} > limite ${args.limit}`);

  // hash de pagina (orden de claves) para detectar paginas duplicadas
  const pageKeyHash = sha256(body.cuotas.map(sourceKey).join("\n"));
  if (pageHashes.has(pageKeyHash)) throw new ContractError(`Pagina duplicada detectada (hash ${pageKeyHash.slice(0, 12)}) en cursor ${cursor ?? "<first>"}`);
  pageHashes.add(pageKeyHash);

  if (p.hayMas) {
    if (!p.siguienteCursor) throw new ContractError("hayMas=true pero siguienteCursor vacio.");
    if (seenCursors.has(p.siguienteCursor)) throw new ContractError(`Cursor repetido detectado: ${p.siguienteCursor.slice(0, 24)}...`);
    // validacion de orden: el cursor debe corresponder a la ultima clave de la pagina
    const decoded = decodeCursor(p.siguienteCursor);
    if (decoded) {
      const last = body.cuotas[body.cuotas.length - 1];
      const expected = `v1|${String(last?.orgCod ?? "").trim()}|${String(last?.socCod ?? "").trim()}|${Number(last?.socPagIte)}`;
      if (decoded !== expected) throw new ContractError(`Cursor fuera de orden: decodifica ${decoded} != ultima clave ${expected}`);
    }
    return { next: p.siguienteCursor, devueltos: p.devueltos };
  }
  if (p.siguienteCursor !== null && p.siguienteCursor !== undefined) throw new ContractError("hayMas=false pero siguienteCursor no es null.");
  return { next: null, devueltos: p.devueltos };
}

function loadCheckpoint(): Checkpoint | null {
  if (!args.resume || !existsSync(CHECKPOINT)) return null;
  const cp = JSON.parse(readFileSync(CHECKPOINT, "utf8")) as Checkpoint;
  if (cp.api !== args.api || cp.limit !== args.limit) throw new Error("Checkpoint incompatible (api/limit). No se reanuda.");
  return cp;
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  mkdirSync(RAW_DIR, { recursive: true });
  acquireLock();

  let cp = loadCheckpoint();
  if (cp) {
    log(`[resume] reanudando extractionId=${cp.extractionId} pages=${cp.pages} records=${cp.records}`);
  } else {
    cp = {
      extractionId: randomUUID(),
      api: args.api,
      baseUrl: BASE,
      limit: args.limit,
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      nextCursor: null,
      pages: 0,
      records: 0,
      seenCursors: [],
      pageHashes: [],
      serverTimeFirst: null,
      serverTimeLast: null,
      done: false,
    };
    // limpiar artefactos de una corrida previa no reanudable
    writeFileSync(STAGING, "", "utf8");
    writeFileSync(KEYS, "", "utf8");
  }

  const seenCursors = new Set(cp.seenCursors);
  const pageHashes = new Set(cp.pageHashes);
  const seenKeys = new Set<string>();
  // reconstruir claves ya vistas (para detectar duplicados entre reanudaciones)
  if (cp.pages > 0 && existsSync(KEYS)) {
    for (const line of readFileSync(KEYS, "utf8").split(/\r?\n/)) if (line.trim()) seenKeys.add(line.trim());
  }

  log(`[start] api=${args.api} base=${BASE} limit=${args.limit} extractionId=${cp.extractionId}`);

  let cursor = cp.nextCursor;
  let pageIndex = cp.pages;
  let records = cp.records;
  let lastRequestAt = 0;
  let duplicates = 0;

  for (;;) {
    if (args.maxPages !== null && pageIndex >= args.maxPages) { log(`[stop] max-pages=${args.maxPages} alcanzado`); break; }

    const wait = MIN_INTERVAL_MS - (Date.now() - lastRequestAt);
    if (wait > 0) await sleep(wait);
    lastRequestAt = Date.now();

    const body = await fetchPage(cursor);
    const { next, devueltos } = validateEnvelope(body, cursor, seenCursors, pageHashes);
    pageIndex += 1;

    const rawName = `page-${String(pageIndex).padStart(5, "0")}.json`;
    writeFileSync(join(RAW_DIR, rawName), JSON.stringify(body), "utf8");

    let pageDup = 0;
    for (const c of body.cuotas ?? []) {
      const k = sourceKey(c);
      if (seenKeys.has(k)) { pageDup += 1; duplicates += 1; }
      else { seenKeys.add(k); appendFileSync(KEYS, k + "\n", "utf8"); }
      appendFileSync(STAGING, JSON.stringify(c) + "\n", "utf8");
    }
    records += devueltos;

    if (body.fechaConsulta) {
      if (!cp.serverTimeFirst) cp.serverTimeFirst = body.fechaConsulta;
      cp.serverTimeLast = body.fechaConsulta;
    }
    if (next) seenCursors.add(next);
    cp.pageHashes = [...pageHashes];
    cp.seenCursors = [...seenCursors];
    cp.pages = pageIndex;
    cp.records = records;
    cp.nextCursor = next;
    cp.updatedAt = new Date().toISOString();
    cp.done = next === null;
    writeFileSync(CHECKPOINT, JSON.stringify(cp, null, 2), "utf8");

    log(`[page ${pageIndex}] devueltos=${devueltos} acumulados=${records} clavesUnicas=${seenKeys.size} dupEnPagina=${pageDup} next=${next ? next.slice(0, 20) + "..." : "null"}`);

    if (next === null) { log("[done] hayMas=false y siguienteCursor=null"); break; }
    cursor = next;
  }

  const stagingHash = sha256(readFileSync(STAGING, "utf8"));
  const keysHash = sha256(readFileSync(KEYS, "utf8"));
  const pageFiles = pageIndex;
  const meta = {
    extractionId: cp.extractionId,
    api: args.api,
    baseUrl: BASE,
    limit: args.limit,
    startedAt: cp.startedAt,
    finishedAt: new Date().toISOString(),
    serverTimeFirst: cp.serverTimeFirst,
    serverTimeLast: cp.serverTimeLast,
    pages: pageFiles,
    records,
    uniqueSourceKeys: seenKeys.size,
    duplicateSourceKeys: duplicates,
    complete: cp.done,
    stagingSha256: stagingHash,
    sourceKeysSha256: keysHash,
    stagingPath: STAGING,
    rawPagesDir: RAW_DIR,
    note: "Datos sensibles en .tmp (no versionado). No se reconstruyo el cursor.",
  };
  writeFileSync(META, JSON.stringify(meta, null, 2), "utf8");
  log(`[meta] ${JSON.stringify({ pages: pageFiles, records, uniqueSourceKeys: seenKeys.size, duplicateSourceKeys: duplicates, complete: cp.done, stagingSha256: stagingHash.slice(0, 16) })}`);
}

main()
  .catch((e) => {
    const fatal = e instanceof FatalError || e instanceof ContractError;
    console.error(`[${fatal ? "FATAL" : "ERROR"}] ${(e as Error).message}`);
    process.exitCode = fatal ? 2 : 1;
  })
  .finally(() => releaseLock());
