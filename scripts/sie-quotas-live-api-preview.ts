import dotenv from "dotenv";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { AssociatesApiClient } from "../modules/afiliaciones/associates-integration/Clients/AssociatesApiClient";

dotenv.config();

const DIR = join(process.cwd(), "reports", "sie-quotas-live-api-full-migration-05");
const CHECKPOINT = join(DIR, "live-preview-checkpoint.json");
const RESULTS = join(DIR, "live-results.jsonl");
const MANIFEST = join(DIR, "live-manifest.jsonl");
const IDENTITY_CACHE = join(DIR, "live-identity-cache.json");

type Args = { mode: "universe" | "preview" | "summary"; api: "prod" | "qa"; limit: number | null; offset: number; concurrency: number; gapMs: number; resume: boolean; pageSize: number };

type UniverseDoc = {
  key: string;
  docType: string;
  docNumber: string;
  codes: string[];
  personId: number | null;
  localCode: string | null;
};

type LocalQuota = {
  id: number;
  person_id: number | null;
  concept: string;
  quota_number: number | null;
  year: number;
  currency: string;
  amount: string;
  accounting_status: string;
  paid_at: string | null;
  period_start: string | null;
  period_end: string | null;
  receipt_serie: string | null;
  receipt_number: string | null;
  soc_cod: string | null;
  institutional_code: string | null;
  legacy_key: string | null;
  contract_version: string | null;
  financial_status: string | null;
  paid_amount: string | null;
  balance_amount: string | null;
  provider: string;
};

const CATEGORIES = ["MATCH", "INSERT_REQUIRED", "UPDATE_REQUIRED", "ENRICH_IDENTITY", "ENRICH_FINANCIAL", "IDENTITY_REPAIR_REQUIRED", "SAFE_REATTRIBUTION", "POTENTIAL_DUPLICATE", "FINANCIAL_CONFLICT", "NATIVE_QUOTA_PROTECTED", "UNLINKED_ASSOCIATE", "SOURCE_ERROR", "REQUIRES_REVIEW"] as const;
type Category = typeof CATEGORIES[number];
type Counts = Record<string, number>;

function parseArgs(argv: string[]): Args {
  const args: Args = { mode: "universe", api: "prod", limit: null, offset: 0, concurrency: 2, gapMs: 100, resume: false, pageSize: 500 };
  for (const raw of argv) {
    if (raw.startsWith("--mode=")) {
      const v = raw.slice(7);
      if (!["universe", "preview", "summary"].includes(v)) throw new Error("--mode inválido.");
      args.mode = v as Args["mode"];
    } else if (raw.startsWith("--api=")) {
      const v = raw.slice(6);
      if (v !== "prod" && v !== "qa") throw new Error("--api debe ser prod o qa.");
      args.api = v;
    } else if (raw.startsWith("--limit=")) args.limit = positive(raw, "--limit");
    else if (raw.startsWith("--offset=")) args.offset = nonNegative(raw, "--offset");
    else if (raw.startsWith("--concurrency=")) args.concurrency = positive(raw, "--concurrency");
    else if (raw.startsWith("--gap-ms=")) args.gapMs = nonNegative(raw, "--gap-ms");
    else if (raw.startsWith("--page-size=")) args.pageSize = positive(raw, "--page-size");
    else if (raw === "--resume") args.resume = true;
    else throw new Error(`Argumento no reconocido: ${raw.split("=")[0]}`);
  }
  return args;
}
function positive(raw: string, flag: string): number { const v = Number(raw.slice(flag.length + 1)); if (!Number.isSafeInteger(v) || v < 1) throw new Error(`${flag} requiere entero positivo.`); return v; }
function nonNegative(raw: string, flag: string): number { const v = Number(raw.slice(flag.length + 1)); if (!Number.isSafeInteger(v) || v < 0) throw new Error(`${flag} requiere entero no negativo.`); return v; }
function writeJson(path: string, value: unknown): void { writeFileSync(path, JSON.stringify(value, null, 2), "utf8"); }
function sha(value: string): string { return createHash("sha256").update(value).digest("hex"); }
function baseUrl(api: "prod" | "qa"): string { return api === "prod" ? "https://secure2.iimp.org:8443/servicio-eventos/api" : "https://secure2.iimp.org:8443/servicio-eventos-pruebas/api"; }
function docKey(docType: string, docNumber: string): string { return `${docType}|${docNumber}`; }
function emptyCounts(): Counts { return Object.fromEntries(CATEGORIES.map((c) => [c, 0])); }
function bump(map: Record<string, number>, key: string): void { map[key] = (map[key] ?? 0) + 1; }
function localKey(concept: string, year: number, quotaNumber: number | null): string { return `${concept}|${year}|${quotaNumber ?? "null"}`; }

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  mkdirSync(DIR, { recursive: true });
  const prisma = new PrismaClient();
  try {
    const config = { ...getConfig(args.api) };
    if (args.mode === "universe" || args.mode === "preview") {
      const client = new AssociatesApiClient(config);
      const universe = await buildUniverse(prisma, client, args);
      writeJson(join(DIR, "live-universe.json"), {
        generatedAt: new Date().toISOString(),
        apiBase: config.baseUrl,
        environment: args.api === "prod" ? "PRODUCCION" : "QA/PRUEBAS",
        totalCodes: universe.totalCodes,
        uniqueDocuments: universe.documents.length,
        duplicateDocumentCodes: universe.totalCodes - universe.documents.length,
        documentsLinkedToLocalPerson: universe.documents.filter((d) => d.personId != null).length,
        documentsWithoutLocalPerson: universe.documents.filter((d) => d.personId == null).length,
        personsWithMultipleCodes: universe.personsWithMultipleCodes,
        fieldCoverage: { liveQuotaFields: ["concepto", "numero", "monto", "moneda", "anno", "tipo", "estadoContable", "fechaPago", "fechaInicio", "fechaFin", "docGSer", "docGNro"], missing: ["OrgCod", "SocCod", "SocPagIte", "importeAbonado", "saldoPendiente", "estadoFinanciero", "documentoFecha", "periodo (Pendiente)"] },
      });
      if (args.mode === "universe") {
        console.log(JSON.stringify({ status: "UNIVERSE_OK", totalCodes: universe.totalCodes, uniqueDocuments: universe.documents.length, linked: universe.documents.filter((d) => d.personId != null).length, unlinked: universe.documents.filter((d) => d.personId == null).length, personsWithMultipleCodes: universe.personsWithMultipleCodes }, null, 2));
        return;
      }
      await runPreview(prisma, client, universe, args);
      return;
    }
    writeSummary();
  } finally {
    await prisma.$disconnect();
  }
}

function getConfig(api: "prod" | "qa") {
  return { baseUrl: baseUrl(api), user: process.env.ASSOCIATES_API_USER ?? "", password: process.env.ASSOCIATES_API_PASSWORD ?? "", timeoutMs: 15000 };
}

async function buildUniverse(prisma: PrismaClient, client: AssociatesApiClient, args: Args) {
  const first = await client.listAssociates({ pagina: 1, tamanioPagina: args.pageSize });
  const pages = Math.max(1, first.totalPaginas || 1);
  const records = [...first.associates];
  for (let page = 2; page <= pages; page += 1) {
    if (args.gapMs > 0) await sleep(args.gapMs);
    const next = await client.listAssociates({ pagina: page, tamanioPagina: args.pageSize });
    records.push(...next.associates);
  }
  const recordsRows = await prisma.$queryRawUnsafe<Array<{ person_id: number | null; external_code: string; source_document_type: string | null; document_number: string | null }>>(
    `SELECT person_id, trim(external_code) AS external_code, source_document_type, document_number FROM sie_associate_records`);
  const personByCode = new Map<string, number>();
  const personByDoc = new Map<string, number>();
  for (const row of recordsRows) {
    if (row.external_code && row.person_id != null) personByCode.set(row.external_code, row.person_id);
    if (row.person_id != null && row.source_document_type && row.document_number) {
      const k = docKey(row.source_document_type, row.document_number);
      if (!personByDoc.has(k)) personByDoc.set(k, row.person_id);
    }
  }
  const docs = new Map<string, UniverseDoc>();
  for (const record of records) {
    const code = String(record.externalCode ?? "").trim();
    const docType = String(record.documentType ?? "").trim();
    const docNumber = String(record.documentNumber ?? "").trim();
    if (!code || !docType || !docNumber) continue;
    const key = docKey(docType, docNumber);
    const existing = docs.get(key);
    if (existing) { existing.codes.push(code); continue; }
    docs.set(key, { key, docType, docNumber, codes: [code], personId: personByDoc.get(key) ?? (personByCode.get(code) ?? null), localCode: null });
  }
  const values = [...docs.values()];
  const personCodeCount = new Map<number, number>();
  for (const row of recordsRows) if (row.person_id != null) personCodeCount.set(row.person_id, (personCodeCount.get(row.person_id) ?? 0) + 1);
  const personsWithMultipleCodes = [...personCodeCount.values()].filter((n) => n > 1).length;
  return { totalCodes: records.length, documents: values, personsWithMultipleCodes };
}

async function runPreview(prisma: PrismaClient, client: AssociatesApiClient, universe: { totalCodes: number; documents: UniverseDoc[] }, args: Args): Promise<void> {
  const docs = universe.documents.slice(args.offset);
  const limit = args.limit != null ? Math.min(args.limit, docs.length) : docs.length;
  const selected = docs.slice(0, limit);
  const universeHash = sha(docs.map((d) => d.key).join("|"));

  let start = 0;
  let state = { counts: emptyCounts(), documents: 0, withQuotas: 0, withoutQuotas: 0, errors: 0, liveQuotas: 0, liveAmount: {} as Record<string, string>, byYear: {} as Record<string, number>, byCurrency: {} as Record<string, number>, byEstado: {} as Record<string, number>, legacyConfirmed: 0, legacyUnconfirmed: 0, noAsociado: 0 };
  if (args.resume && existsSync(CHECKPOINT)) {
    const saved = JSON.parse(readFileSync(CHECKPOINT, "utf8")) as typeof state & { universeHash: string; nextIndex: number };
    if (saved.universeHash !== universeHash) throw new Error("Checkpoint no corresponde al universo actual.");
    start = saved.nextIndex;
    state = { counts: saved.counts, documents: saved.documents, withQuotas: saved.withQuotas, withoutQuotas: saved.withoutQuotas, errors: saved.errors, noAsociado: saved.noAsociado ?? 0, liveQuotas: saved.liveQuotas, liveAmount: saved.liveAmount, byYear: saved.byYear, byCurrency: saved.byCurrency, byEstado: saved.byEstado, legacyConfirmed: saved.legacyConfirmed, legacyUnconfirmed: saved.legacyUnconfirmed };
  } else {
    writeFileSync(RESULTS, "", "utf8");
    writeFileSync(MANIFEST, "", "utf8");
  }

  const localRows = await prisma.$queryRawUnsafe<LocalQuota[]>(`
    SELECT id, person_id, concept::text AS concept, quota_number, year, currency, amount::text AS amount,
           accounting_status::text AS accounting_status, paid_at::text AS paid_at, period_start::text AS period_start,
           period_end::text AS period_end, receipt_serie, receipt_number, soc_cod, institutional_code, legacy_key,
           contract_version, financial_status::text AS financial_status, paid_amount::text AS paid_amount,
           balance_amount::text AS balance_amount, provider
    FROM associate_quotas`);
  const byPerson = new Map<number, LocalQuota[]>();
  for (const row of localRows) if (row.person_id != null) { const arr = byPerson.get(row.person_id) ?? []; arr.push(row); byPerson.set(row.person_id, arr); }

  const results: string[] = [];
  const manifest: string[] = [];
  let index = start;
  while (index < selected.length) {
    const batch = selected.slice(index, Math.min(index + args.concurrency * 4, selected.length));
    const batchResults = await runPool(batch, args.concurrency, async (doc) => {
      if (args.gapMs > 0) await sleep(args.gapMs);
      return evaluateDocument(client, doc, byPerson);
    });
    for (const result of batchResults) {
      state.documents += 1;
      state.liveQuotas += result.liveCount;
      if (result.liveCount > 0) state.withQuotas += 1; else state.withoutQuotas += 1;
      if (result.error) state.errors += 1;
      state.noAsociado += result.noAsociado;
      for (const [k, v] of Object.entries(result.counts)) state.counts[k] = (state.counts[k] ?? 0) + v;
      for (const [k, v] of Object.entries(result.byYear)) state.byYear[k] = (state.byYear[k] ?? 0) + v;
      for (const [k, v] of Object.entries(result.byCurrency)) state.byCurrency[k] = (state.byCurrency[k] ?? 0) + v;
      for (const [k, v] of Object.entries(result.byEstado)) state.byEstado[k] = (state.byEstado[k] ?? 0) + v;
      for (const [k, v] of Object.entries(result.amountByCurrency)) state.liveAmount[k] = addMoney(state.liveAmount[k], v);
      state.legacyConfirmed += result.legacyConfirmed;
      state.legacyUnconfirmed += result.legacyUnconfirmed;
      results.push(JSON.stringify(result.row));
      for (const m of result.items) manifest.push(JSON.stringify(m));
    }
    index += batch.length;
    appendFileSync(RESULTS, results.join("\n") + (results.length ? "\n" : ""), "utf8");
    appendFileSync(MANIFEST, manifest.join("\n") + (manifest.length ? "\n" : ""), "utf8");
    results.length = 0; manifest.length = 0;
    writeJson(CHECKPOINT, { universeHash, nextIndex: index, total: selected.length, ...state, updatedAt: new Date().toISOString() });
    writeJson(join(DIR, "live-preview-summary.json"), buildSummary(state, selected.length, universe.totalCodes, args));
    console.error(JSON.stringify({ stage: "preview", index, total: selected.length, documents: state.documents, errors: state.errors }));
  }
  writeJson(join(DIR, "live-preview-summary.json"), buildSummary(state, selected.length, universe.totalCodes, args));
  console.log(JSON.stringify({ status: "PREVIEW_OK", processed: state.documents, total: selected.length, counts: state.counts, liveQuotas: state.liveQuotas, errors: state.errors }, null, 2));
}

function evaluateDocument(client: AssociatesApiClient, doc: UniverseDoc, byPerson: Map<number, LocalQuota[]>) {
  return (async () => {
    const t0 = Date.now();
    const row = { docHash: sha(doc.key), codes: doc.codes, personId: doc.personId, ms: 0 };
    try {
      const state = await client.getAssociateStateForQuotas({ tipoDocumento: doc.docType as "1" | "4" | "7", numDocumento: doc.docNumber });
      const live = state.status === true ? state.cuotas : [];
      const local = doc.personId != null ? (byPerson.get(doc.personId) ?? []) : [];
      if (state.status !== true) {
        const counts = emptyCounts();
        if (doc.personId == null) counts.UNLINKED_ASSOCIATE = 1; else counts.REQUIRES_REVIEW = 1;
        return {
          row: { ...row, liveStatus: false, liveCount: 0, localCount: local.length, counts, byYear: {}, byCurrency: {}, byEstado: {}, amountByCurrency: {}, legacyConfirmed: 0, legacyUnconfirmed: 0, noAsociado: 1, ms: Date.now() - t0 },
          counts, byYear: {}, byCurrency: {}, byEstado: {}, amountByCurrency: {}, liveCount: 0, legacyConfirmed: 0, legacyUnconfirmed: 0, noAsociado: 1, error: false,
          items: [{ category: doc.personId == null ? "UNLINKED_ASSOCIATE" : "REQUIRES_REVIEW", personId: doc.personId, reason: "LIVE_NO_ASOCIADO" }],
        };
      }
      const counts = emptyCounts();
      const byYear: Record<string, number> = {};
      const byCurrency: Record<string, number> = {};
      const byEstado: Record<string, number> = {};
      const amountByCurrency: Record<string, string> = {};
      const items: unknown[] = [];
      let legacyConfirmed = 0, legacyUnconfirmed = 0;
      const localByKey = new Map<string, LocalQuota[]>();
      for (const l of local) { const k = localKey(l.concept, l.year, l.quota_number); const arr = localByKey.get(k) ?? []; arr.push(l); localByKey.set(k, arr); }
      const seen = new Set<string>();
      for (const q of live) {
        const concept = q.concepto === "CUOTA" ? "CUOTA" : "INSCRIPCION";
        const key = localKey(concept, q.anno, q.concepto === "CUOTA" ? q.numero : null);
        seen.add(key);
        bump(byYear, String(q.anno)); bump(byCurrency, q.moneda); bump(byEstado, q.estadoContable);
        amountByCurrency[q.moneda] = addMoney(amountByCurrency[q.moneda], String(q.monto));
        const candidates = localByKey.get(key) ?? [];
        if (doc.personId == null) { counts.UNLINKED_ASSOCIATE += 1; continue; }
        if (candidates.length === 0) { counts.INSERT_REQUIRED += 1; items.push({ category: "INSERT_REQUIRED", personId: doc.personId, code: doc.codes[0], concept, year: q.anno, number: q.numero ?? null, amount: q.monto, currency: q.moneda, estado: q.estadoContable, reason: "MISSING_IN_LOCAL" }); continue; }
        if (candidates.length > 1) { counts.POTENTIAL_DUPLICATE += 1; items.push({ category: "POTENTIAL_DUPLICATE", personId: doc.personId, concept, year: q.anno, number: q.numero ?? null, reason: "MULTIPLE_LOCAL_MATCHES" }); continue; }
        const l = candidates[0];
        if (l.provider !== "SIE") { counts.NATIVE_QUOTA_PROTECTED += 1; continue; }
        const amountDiff = Math.abs(Number(l.amount) - Number(q.monto)) > 0.009;
        const currencyDiff = l.currency !== q.moneda;
        const expectedEstado = q.estadoContable === "Facturado" ? "FACTURADO" : "PENDIENTE";
        const estadoDiff = l.accounting_status !== expectedEstado;
        if (l.financial_status === "PAGADA" && expectedEstado === "PENDIENTE") { counts.FINANCIAL_CONFLICT += 1; items.push({ category: "FINANCIAL_CONFLICT", personId: doc.personId, existingId: l.id, concept, year: q.anno, number: q.numero ?? null, localStatus: l.financial_status, liveEstado: q.estadoContable, reason: "LOCAL_PAID_LIVE_PENDING" }); continue; }
        if (amountDiff || currencyDiff || estadoDiff) { counts.UPDATE_REQUIRED += 1; items.push({ category: "UPDATE_REQUIRED", personId: doc.personId, existingId: l.id, concept, year: q.anno, number: q.numero ?? null, amountDiff, currencyDiff, estadoDiff, reason: "FIELD_DIFFERENCE" }); continue; }
        if (l.legacy_key != null) { legacyConfirmed += 1; counts.ENRICH_IDENTITY += 1; continue; }
        if (l.institutional_code == null && l.soc_cod == null) { counts.SAFE_REATTRIBUTION += 1; items.push({ category: "SAFE_REATTRIBUTION", personId: doc.personId, existingId: l.id, concept, year: q.anno, number: q.numero ?? null, proposedCode: doc.codes.length === 1 ? doc.codes[0] : null, reason: "NULL_CODE_NATURAL_MATCH" }); continue; }
        counts.MATCH += 1;
      }
      for (const l of local) {
        if (seen.has(localKey(l.concept, l.year, l.quota_number))) continue;
        counts.REQUIRES_REVIEW += 1;
        if (l.legacy_key != null) legacyUnconfirmed += 1;
        items.push({ category: "REQUIRES_REVIEW", personId: doc.personId, existingId: l.id, concept: l.concept, year: l.year, number: l.quota_number, reason: "LOCAL_NOT_IN_LIVE_SOURCE" });
      }
      return { row: { ...row, liveStatus: true, liveCount: live.length, localCount: local.length, counts, byYear, byCurrency, byEstado, amountByCurrency, legacyConfirmed, legacyUnconfirmed, noAsociado: 0, ms: Date.now() - t0 }, counts, byYear, byCurrency, byEstado, amountByCurrency, liveCount: live.length, legacyConfirmed, legacyUnconfirmed, noAsociado: 0, error: false, items };
    } catch (error) {
      return { row: { ...row, error: error instanceof Error ? error.message : String(error), ms: Date.now() - t0 }, counts: { ...emptyCounts(), SOURCE_ERROR: 1 }, byYear: {}, byCurrency: {}, byEstado: {}, amountByCurrency: {}, liveCount: 0, legacyConfirmed: 0, legacyUnconfirmed: 0, noAsociado: 0, error: true, items: [{ category: "SOURCE_ERROR", personId: doc.personId, reason: "LIVE_API_ERROR" }] };
    }
  })();
}

async function runPool<T, R>(items: readonly T[], concurrency: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, async () => {
    while (true) { const i = cursor++; if (i >= items.length) return; results[i] = await worker(items[i]); }
  });
  await Promise.all(workers);
  return results;
}
const ZERO = BigInt(0);
const ONE = BigInt(1);
const SCALE = BigInt(10000);
function addMoney(a: string | undefined, b: string | number): string {
  const toCents = (v: string | number) => { const s = String(v); const m = /^(-?)(\d+)(?:\.(\d{1,4}))?$/.exec(s); if (!m) return ZERO; const sign = m[1] === "-" ? -ONE : ONE; return sign * (BigInt(m[2]) * SCALE + BigInt((m[3] ?? "").padEnd(4, "0"))); };
  const sum = toCents(a ?? "0") + toCents(b);
  const sign = sum < ZERO ? "-" : ""; const abs = sum < ZERO ? -sum : sum;
  return `${sign}${abs / SCALE}.${String(abs % SCALE).padStart(4, "0")}`;
}
function buildSummary(state: { counts: Counts; documents: number; withQuotas: number; withoutQuotas: number; errors: number; noAsociado: number; liveQuotas: number; liveAmount: Record<string, string>; byYear: Record<string, number>; byCurrency: Record<string, number>; byEstado: Record<string, number>; legacyConfirmed: number; legacyUnconfirmed: number }, selectedTotal: number, universeTotal: number, args: Args) {
  return { generatedAt: new Date().toISOString(), api: args.api === "prod" ? "PRODUCCION" : "QA/PRUEBAS", selectedTotal, universeTotal, processedDocuments: state.documents, withQuotas: state.withQuotas, withoutQuotas: state.withoutQuotas, errors: state.errors, noAsociado: state.noAsociado, liveQuotas: state.liveQuotas, counts: state.counts, liveAmountByCurrency: state.liveAmount, byYear: state.byYear, byCurrency: state.byCurrency, byEstado: state.byEstado, legacyKeyValidation: { confirmedByNaturalIdentity: state.legacyConfirmed, unconfirmed: state.legacyUnconfirmed }, fieldCoverageGap: ["OrgCod", "SocCod", "SocPagIte", "importeAbonado", "saldoPendiente", "estadoFinanciero", "documentoFecha", "periodo en Pendiente"], paidBalance: "NO_DISPONIBLE_EN_API_VIVA" };
}
function writeSummary(): void {
  if (!existsSync(CHECKPOINT)) throw new Error("No hay checkpoint de preview.");
  const saved = JSON.parse(readFileSync(CHECKPOINT, "utf8")) as Record<string, unknown>;
  writeJson(join(DIR, "live-preview-summary.json"), { generatedAt: new Date().toISOString(), checkpoint: saved });
}
function sleep(ms: number): Promise<void> { return new Promise((r) => setTimeout(r, ms)); }

main().catch((error) => { console.error(JSON.stringify({ status: "FAILED", message: error instanceof Error ? error.message : String(error) })); process.exitCode = 1; });
