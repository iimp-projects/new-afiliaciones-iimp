import dotenv from "dotenv";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient, type DocumentType } from "@prisma/client";
import { AssociatesApiClient } from "../modules/afiliaciones/associates-integration/Clients/AssociatesApiClient";
import { getAssociatesApiConfig } from "../modules/afiliaciones/associates-integration/Config/AssociatesApiConfig";
import { PrismaQuotaUniverseRepository } from "../modules/afiliaciones/quotas/Repositories/PrismaQuotaUniverseRepository";
import { QuotaCodeUniverseService } from "../modules/afiliaciones/quotas/Services/QuotaCodeUniverseService";
import { QuotaSieClient } from "../modules/afiliaciones/quotas/Services/QuotaSieClient";
import { QuotaNormalizer } from "../modules/afiliaciones/quotas/Services/QuotaNormalizer";
import { planFinancialEnrichment, type FinancialPlanItem } from "../modules/afiliaciones/quotas/Services/QuotaFinancialPlanner";
import { toQuotaRecord } from "../modules/afiliaciones/quotas/Repositories/quotaRepositoryMappers";
import type { AssociateQuotaRecord, NormalizedQuota } from "../modules/afiliaciones/quotas/Models/QuotaModels";
import type { QuotaCodeCandidate } from "../modules/afiliaciones/quotas/Models/QuotaCodeUniverse";

dotenv.config();
dotenv.config({ path: ".env.local", override: true });

const REPORT_DIR = join(process.cwd(), "reports", "sie-quotas-full-migration-03");
const CHECKPOINT = join(REPORT_DIR, "preview-checkpoint.json");

type Category =
  | "MATCH"
  | "INSERT_REQUIRED"
  | "ENRICH_REQUIRED"
  | "UPDATE_REQUIRED"
  | "IDENTITY_REPAIR_REQUIRED"
  | "SAFE_REATTRIBUTION"
  | "POTENTIAL_DUPLICATE"
  | "FINANCIAL_CONFLICT"
  | "UNLINKED_ASSOCIATE"
  | "AMBIGUOUS_IDENTITY"
  | "SOURCE_ERROR"
  | "REQUIRES_REVIEW";

type Args = {
  api: "local" | "institutional";
  limit: number | null;
  offset: number;
  batchSize: number;
  concurrency: number;
  gapMs: number;
  pageSize: number;
  maxPages: number;
  resume: boolean;
  codesFile: string | null;
  maxCodes: number | null;
};

type ManifestItem = {
  category: Category;
  reason: string;
  code: string;
  personId: number | null;
  socPagIte: number | null;
  legacyKey: string | null;
  concept: string | null;
  year: number | null;
  quotaNumber: number | null;
  currency: string | null;
  originalAmount: string | null;
  paidAmount: string | null;
  balanceAmount: string | null;
  existingId: number | null;
  differences: string[];
  action: string;
};

type CoverageRow = {
  code: string;
  personId: number | null;
  universeStatus: string;
  status: "HAS_QUOTAS" | "NO_QUOTAS" | "ERROR" | "SKIPPED";
  found: number;
  matched: number;
  insertRequired: number;
  enrichRequired: number;
  updateRequired: number;
  identityRepair: number;
  safeReattribution: number;
  potentialDuplicate: number;
  financialConflict: number;
  requiresReview: number;
  sourceError: number;
  errorCode: string | null;
};

type MoneyBucket = {
  count: number;
  original: bigint;
  paid: bigint;
  balance: bigint;
  unknownOriginal: number;
  unknownPaid: number;
  unknownBalance: number;
};

type Accumulator = {
  counts: Record<Category, number>;
  byCodeStatus: Record<string, number>;
  byYear: Record<string, number>;
  byCurrency: Record<string, number>;
  byConcept: Record<string, number>;
  byFinancialStatus: Record<string, number>;
  sie: Record<string, MoneyBucket>;
  byCategoryMoney: Record<string, Record<string, MoneyBucket>>;
  asOfMin: string | null;
  asOfMax: string | null;
};

function parseArgs(argv: readonly string[]): Args {
  const args: Args = { api: "local", limit: null, offset: 0, batchSize: 50, concurrency: 4, gapMs: 0, pageSize: 500, maxPages: 100, resume: false, codesFile: null, maxCodes: null };
  for (const raw of argv) {
    if (raw === "--resume") args.resume = true;
    else if (raw.startsWith("--api=")) {
      const v = raw.slice("--api=".length);
      if (v !== "local" && v !== "institutional") throw new Error("--api debe ser local o institutional.");
      args.api = v;
    } else if (raw.startsWith("--limit=")) args.limit = positive(raw, "--limit");
    else if (raw.startsWith("--offset=")) args.offset = nonNegative(raw, "--offset");
    else if (raw.startsWith("--batch-size=")) args.batchSize = positive(raw, "--batch-size");
    else if (raw.startsWith("--concurrency=")) args.concurrency = positive(raw, "--concurrency");
    else if (raw.startsWith("--gap-ms=")) args.gapMs = nonNegative(raw, "--gap-ms");
    else if (raw.startsWith("--page-size=")) args.pageSize = positive(raw, "--page-size");
    else if (raw.startsWith("--max-pages=")) args.maxPages = positive(raw, "--max-pages");
    else if (raw.startsWith("--max-codes=")) args.maxCodes = positive(raw, "--max-codes");
    else if (raw.startsWith("--codes-file=")) args.codesFile = raw.slice("--codes-file=".length);
    else throw new Error(`Argumento no reconocido: ${raw.split("=")[0]}`);
  }
  return args;
}

function positive(raw: string, flag: string): number {
  const v = Number(raw.slice(flag.length + 1));
  if (!Number.isSafeInteger(v) || v < 1) throw new Error(`${flag} requiere un entero positivo.`);
  return v;
}

function nonNegative(raw: string, flag: string): number {
  const v = Number(raw.slice(flag.length + 1));
  if (!Number.isSafeInteger(v) || v < 0) throw new Error(`${flag} requiere un entero no negativo.`);
  return v;
}

function emptyAccumulator(): Accumulator {
  return {
    counts: {
      MATCH: 0, INSERT_REQUIRED: 0, ENRICH_REQUIRED: 0, UPDATE_REQUIRED: 0,
      IDENTITY_REPAIR_REQUIRED: 0, SAFE_REATTRIBUTION: 0, POTENTIAL_DUPLICATE: 0,
      FINANCIAL_CONFLICT: 0, UNLINKED_ASSOCIATE: 0, AMBIGUOUS_IDENTITY: 0,
      SOURCE_ERROR: 0, REQUIRES_REVIEW: 0,
    },
    byCodeStatus: {},
    byYear: {}, byCurrency: {}, byConcept: {}, byFinancialStatus: {},
    sie: {}, byCategoryMoney: {}, asOfMin: null, asOfMax: null,
  };
}

const ZERO = BigInt(0);
const ONE = BigInt(1);
const SCALE = BigInt(10000);
function toMinor(value: string | null | undefined): bigint | null {
  if (value == null) return null;
  const m = /^(-?)(\d{1,12})(?:\.(\d{1,4}))?$/.exec(value.trim());
  if (!m) return null;
  const sign = m[1] === "-" ? -ONE : ONE;
  const fraction = (m[3] ?? "").padEnd(4, "0");
  return sign * (BigInt(m[2]) * SCALE + BigInt(fraction));
}
function formatMinor(value: bigint): string {
  const sign = value < ZERO ? "-" : "";
  const abs = value < ZERO ? -value : value;
  return `${sign}${abs / SCALE}.${String(abs % SCALE).padStart(4, "0")}`;
}
function moneyBucket(map: Record<string, MoneyBucket>, currency: string): MoneyBucket {
  return map[currency] ?? (map[currency] = { count: 0, original: ZERO, paid: ZERO, balance: ZERO, unknownOriginal: 0, unknownPaid: 0, unknownBalance: 0 });
}
function addMoney(map: Record<string, MoneyBucket>, currency: string, original: string | null, paid: string | null, balance: string | null): void {
  const bucket = moneyBucket(map, currency);
  bucket.count += 1;
  const o = toMinor(original); if (o == null) bucket.unknownOriginal += 1; else bucket.original += o;
  const p = toMinor(paid); if (p == null) bucket.unknownPaid += 1; else bucket.paid += p;
  const b = toMinor(balance); if (b == null) bucket.unknownBalance += 1; else bucket.balance += b;
}
function serializeMoney(map: Record<string, MoneyBucket>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [currency, bucket] of Object.entries(map)) {
    out[currency] = {
      count: bucket.count,
      original: formatMinor(bucket.original),
      paid: formatMinor(bucket.paid),
      balance: formatMinor(bucket.balance),
      unknownOriginal: bucket.unknownOriginal,
      unknownPaid: bucket.unknownPaid,
      unknownBalance: bucket.unknownBalance,
    };
  }
  return out;
}

function naturalKey(personId: number | null, concept: string, year: number, quotaNumber: number | null): string {
  return `${personId ?? "null"}|${concept}|${year}|${quotaNumber ?? "null"}`;
}

function financialCurrency(quota: NormalizedQuota): string {
  return quota.financial?.currencyNormalized ?? quota.currency ?? "UNKNOWN";
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  mkdirSync(REPORT_DIR, { recursive: true });

  const prisma = new PrismaClient();
  try {
    assertLocalDatabase(process.env.DATABASE_URL);
    if (args.api === "local") {
      process.env.ASSOCIATES_API_BASE_URL = "http://localhost:8080/servicio-eventos/api";
    } else {
      // Institucional: valor de .env (QA/PRUEBAS). Solo lectura.
      delete process.env.ASSOCIATES_API_BASE_URL;
      const base = readEnvValue(".env", "ASSOCIATES_API_BASE_URL");
      if (base) process.env.ASSOCIATES_API_BASE_URL = base;
    }
    const config = getAssociatesApiConfig();
    const apiHost = new URL(config.baseUrl).host;
    const environment = /pruebas|qa/i.test(config.baseUrl) ? "QA/PRUEBAS" : "LOCAL/NO_CLASIFICADO";
    console.error(JSON.stringify({ stage: "connections", source: { apiHost, environment, readOnly: true }, destination: { database: databaseLabel(process.env.DATABASE_URL), host: "localhost" } }));

    const client = new AssociatesApiClient(config);
    const universeRepository = new PrismaQuotaUniverseRepository(prisma);
    const universeService = new QuotaCodeUniverseService(universeRepository);

    // Universo por código. Para directed se toma de --codes-file.
    let candidates: QuotaCodeCandidate[];
    let universeReport: unknown;
    if (args.codesFile) {
      const requested = new Set(JSON.parse(readFileSync(args.codesFile, "utf8")) as string[]);
      const fromRecords = await universeService.resolveFromRecords();
      candidates = fromRecords.candidates.filter((candidate) => requested.has(candidate.code));
      universeReport = { source: "CODES_FILE", requested: requested.size, selected: candidates.length };
    } else {
      const selection = await universeService.resolveFromApi(client, {
        pageSize: args.pageSize,
        maxPages: args.maxPages,
        gapMs: 50,
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      });
      // El padrón de la API puede no incluir códigos históricos que sí están en
      // los registros locales. Se agregan para no perder obligaciones.
      const recordsSelection = await universeService.resolveFromRecords();
      const union = new Map(selection.candidates.map((candidate) => [candidate.code, candidate]));
      let recordsOnly = 0;
      for (const candidate of recordsSelection.candidates) {
        if (!union.has(candidate.code)) {
          union.set(candidate.code, candidate);
          recordsOnly += 1;
        }
      }
      candidates = [...union.values()];
      universeReport = { ...selection.report, recordsOnly, recordsTotal: recordsSelection.report.totalCodes };
    }
    candidates = candidates.sort((a, b) => a.code.localeCompare(b.code));
    if (args.offset) candidates = candidates.slice(args.offset);
    if (args.maxCodes != null) candidates = candidates.slice(0, args.maxCodes);
    if (args.limit != null) candidates = candidates.slice(0, args.limit);

    const universeKey = createHash("sha256").update(candidates.map((c) => c.code).join("|")).digest("hex");
    let startIndex = 0;
    let accumulator = emptyAccumulator();
    let processedCodes = 0;
    let coverage: CoverageRow[] = [];
    if (args.resume && existsSync(CHECKPOINT)) {
      const saved = JSON.parse(readFileSync(CHECKPOINT, "utf8")) as { universeKey: string; nextIndex: number; accumulator: Accumulator; processedCodes: number; coverage?: CoverageRow[] };
      if (saved.universeKey !== universeKey) throw new Error("El checkpoint no corresponde al universo actual.");
      startIndex = saved.nextIndex;
      accumulator = reviveAccumulator(saved.accumulator);
      processedCodes = saved.processedCodes;
      coverage = saved.coverage ?? [];
    }

    const localRows = (await prisma.associateQuota.findMany()).map(toQuotaRecord);
    const byCode = new Map<string, AssociateQuotaRecord[]>();
    const nullCodeByPerson = new Map<number, AssociateQuotaRecord[]>();
    const otherCodeByPersonNatural = new Map<string, AssociateQuotaRecord[]>();
    const nullCodeIds = new Set<number>();
    for (const row of localRows) {
      const code = row.socCod ?? row.institutionalCode ?? null;
      if (code) {
        const list = byCode.get(code) ?? [];
        list.push(row);
        byCode.set(code, list);
        const key = naturalKey(row.personId, row.concept, row.year, row.quotaNumber);
        const natural = otherCodeByPersonNatural.get(key) ?? [];
        natural.push(row);
        otherCodeByPersonNatural.set(key, natural);
      } else if (row.personId != null) {
        const list = nullCodeByPerson.get(row.personId) ?? [];
        list.push(row);
        nullCodeByPerson.set(row.personId, list);
        nullCodeIds.add(row.id);
      }
    }

    const sie = new QuotaSieClient(client, { maxAttempts: 3, circuitBreakerThreshold: 50, circuitBreakerCooldownMs: 5000 });
    const normalizer = new QuotaNormalizer();
    const manifestPath = join(REPORT_DIR, "preview-manifest.jsonl");
    if (startIndex === 0) writeFileSync(manifestPath, "", "utf8");
    const reattributed = new Map<number, ManifestItem>();
    if (startIndex > 0 && existsSync(manifestPath)) {
      for (const line of readFileSync(manifestPath, "utf8").split(/\r?\n/)) {
        if (!line.trim()) continue;
        try {
          const item = JSON.parse(line) as ManifestItem;
          if (item.existingId != null && nullCodeIds.has(item.existingId)) reattributed.set(item.existingId, item);
        } catch { /* línea incompleta al reanudar */ }
      }
    }

    const total = candidates.length;
    console.error(JSON.stringify({ stage: "start", universe: universeReport, total: total, startIndex, concurrency: args.concurrency }));

    let index = startIndex;
    while (index < total) {
      const batch = candidates.slice(index, Math.min(index + args.batchSize, total));
      const results = await runPool(batch, args.concurrency, async (candidate) => processCode(candidate));
      const batchItems: ManifestItem[] = [];
      for (const result of results) {
        coverage.push(result.coverage);
        mergeAccumulator(accumulator, result);
        for (const item of result.items) {
          batchItems.push(item);
          if (item.existingId != null && nullCodeIds.has(item.existingId)) reattributed.set(item.existingId, item);
        }
        processedCodes += 1;
      }
      index += batch.length;
      if (batchItems.length > 0) appendFileSync(manifestPath, `${batchItems.map((item) => JSON.stringify(item)).join("\n")}\n`, "utf8");
      writeFileSync(CHECKPOINT, JSON.stringify({ universeKey, nextIndex: index, processedCodes, accumulator, coverage, updatedAt: new Date().toISOString() }, (_key, value) => (typeof value === "bigint" ? value.toString() : value)), "utf8");
      if (args.gapMs > 0) await new Promise((resolve) => setTimeout(resolve, args.gapMs));
      console.error(JSON.stringify({ stage: "progress", processedCodes, total, index }));
    }

    // 247: filas sin código que no aparecieron en ningún plan.
    const directed247 = [...nullCodeIds].map((id) => reattributed.get(id) ?? { id, category: "REQUIRES_REVIEW", reason: "NO_V2_MATCH", legacyKey: null });
    writeJson(join(REPORT_DIR, "directed-247-verified.json"), directed247);
    writeJson(join(REPORT_DIR, "financial-reconciliation.json"), buildReconciliation(accumulator, localRows));
    writeJson(join(REPORT_DIR, "manifest-summary.json"), buildSummary(accumulator, processedCodes, total, universeReport, args));
    writeJson(join(REPORT_DIR, "coverage-by-code.json"), coverage);
    console.log(JSON.stringify({ status: "PREVIEW_DONE", processedCodes, total, counts: accumulator.counts, asOf: { min: accumulator.asOfMin, max: accumulator.asOfMax } }, null, 2));

    async function processCode(candidate: QuotaCodeCandidate): Promise<{ coverage: CoverageRow; items: ManifestItem[]; normalized: NormalizedQuota[] }> {
      const base: CoverageRow = {
        code: candidate.code, personId: candidate.personId, universeStatus: candidate.status, status: "SKIPPED",
        found: 0, matched: 0, insertRequired: 0, enrichRequired: 0, updateRequired: 0, identityRepair: 0,
        safeReattribution: 0, potentialDuplicate: 0, financialConflict: 0, requiresReview: 0, sourceError: 0, errorCode: null,
      };
      if (candidate.status === "UNLINKED") {
        base.status = "SKIPPED";
        return { coverage: base, items: [manifest("UNLINKED_ASSOCIATE", "NO_PERSON_LINK", candidate, null, null, null, null)], normalized: [] };
      }
      if (candidate.status === "AMBIGUOUS_IDENTITY") {
        base.status = "SKIPPED";
        return { coverage: base, items: [manifest("AMBIGUOUS_IDENTITY", "LINK_CONFLICT", candidate, null, null, null, null)], normalized: [] };
      }
      if (candidate.status === "SPECIAL_CODE" || candidate.status === "INVALID_DOCUMENT" || !candidate.documentType || !candidate.documentNumber) {
        base.status = "ERROR";
        base.errorCode = "INVALID_IDENTITY";
        return { coverage: base, items: [manifest("REQUIRES_REVIEW", `UNIVERSE_${candidate.status}`, candidate, null, null, null, null)], normalized: [] };
      }

      const query = await sie.queryFinancialBySocCod(candidate.code);
      if (query.kind !== "STATE" || !query.state.status) {
        base.status = "ERROR";
        base.errorCode = query.kind === "FAILED" ? query.error.code : "NOT_FOUND";
        base.sourceError = 1;
        return { coverage: base, items: [manifest("SOURCE_ERROR", base.errorCode, candidate, null, null, null, null)], normalized: [] };
      }
      if (query.state.fechaConsulta) {
        if (!accumulator.asOfMin || query.state.fechaConsulta < accumulator.asOfMin) accumulator.asOfMin = query.state.fechaConsulta;
        if (!accumulator.asOfMax || query.state.fechaConsulta > accumulator.asOfMax) accumulator.asOfMax = query.state.fechaConsulta;
      }
      if (query.state.cuotas.length === 0) {
        base.status = "NO_QUOTAS";
        return { coverage: base, items: [], normalized: [] };
      }

      let normalized: NormalizedQuota[];
      try {
        normalized = normalizer.normalizeFinancial(query.state, {
          provider: "SIE",
          documentType: candidate.documentType as DocumentType,
          documentNumber: candidate.documentNumber,
          institutionalCode: candidate.code,
        });
      } catch (error) {
        base.status = "ERROR";
        base.errorCode = "NORMALIZATION_FAILED";
        base.sourceError = 1;
        return { coverage: base, items: [manifest("SOURCE_ERROR", "NORMALIZATION_FAILED", candidate, null, null, null, null)], normalized: [] };
      }

      const existing = dedupeById([
        ...(byCode.get(candidate.code) ?? []),
        ...(candidate.personId != null ? (nullCodeByPerson.get(candidate.personId) ?? []) : []),
      ]);
      const plan = planFinancialEnrichment(normalized, existing, { allowHistoricalInsert: true });
      base.status = "HAS_QUOTAS";
      base.found = normalized.length;
      for (const quota of normalized) {
        addMoney(accumulator.sie, financialCurrency(quota), quota.financial?.originalAmount ?? null, quota.financial?.paidAmount ?? null, quota.financial?.balanceAmount ?? null);
        bump(accumulator.byYear, String(quota.year));
        bump(accumulator.byCurrency, financialCurrency(quota));
        bump(accumulator.byConcept, quota.concept);
        bump(accumulator.byFinancialStatus, quota.financial?.financialStatus ?? "DESCONOCIDA");
      }

      const usage = new Map<number, number>();
      for (const item of plan.items) if (item.existing) usage.set(item.existing.id, (usage.get(item.existing.id) ?? 0) + 1);
      const items: ManifestItem[] = [];
      for (const item of plan.items) {
        const classified = classify(item, candidate, usage);
        base[coverageField(classified.category)] += 1;
        if (classified.category === "MATCH") {
          accumulator.counts.MATCH += 1;
          addMoneyCategory(accumulator, classified.category, item.quota);
          continue;
        }
        items.push(classified);
        addMoneyCategory(accumulator, classified.category, item.quota);
      }
      for (const row of plan.missingInSource) {
        base.requiresReview += 1;
        items.push(manifest("REQUIRES_REVIEW", "MISSING_IN_SOURCE_SNAPSHOT", candidate, row, null, null, ["MISSING_IN_SOURCE"]));
        addMoneyCategoryFromRecord(accumulator, "REQUIRES_REVIEW", row);
      }
      return { coverage: base, items, normalized };
    }

    function classify(item: FinancialPlanItem, candidate: QuotaCodeCandidate, usage: Map<number, number>): ManifestItem {
      if (item.action === "MATCH") return manifest("MATCH", "ALREADY_SYNCED", candidate, item.existing ?? null, item.quota, null, item.differences);
      if (item.action === "INSERT") {
        const natural = otherCodeByPersonNatural.get(naturalKey(candidate.personId, item.quota.concept, item.quota.year, item.quota.quotaNumber)) ?? [];
        const cross = natural.find((row) => (row.socCod ?? row.institutionalCode) != null && (row.socCod ?? row.institutionalCode) !== candidate.code && row.legacyKey == null);
        if (cross) {
          const category: Category = item.quota.concept === "INSCRIPCION" ? "POTENTIAL_DUPLICATE" : "IDENTITY_REPAIR_REQUIRED";
          return manifest(category, item.quota.concept === "INSCRIPCION" ? "CROSS_CODE_ENROLLMENT" : "CROSS_CODE_LABEL", candidate, cross, item.quota, "INSERT", item.differences);
        }
        return manifest("INSERT_REQUIRED", "MISSING_IN_TARGET", candidate, null, item.quota, "INSERT", item.differences);
      }
      if (item.action === "ENRICH") {
        if (item.existing && usage.get(item.existing.id)! > 1) {
          return manifest("POTENTIAL_DUPLICATE", "MULTIPLE_INCOMING_MATCH_SAME_ROW", candidate, item.existing, item.quota, "ENRICH", item.differences);
        }
        if (item.existing && item.existing.institutionalCode == null && item.existing.socCod == null) {
          return manifest("SAFE_REATTRIBUTION", "NULL_CODE_MATCHED", candidate, item.existing, item.quota, "ENRICH", item.differences);
        }
        // Una fila V1 no tiene datos financieros v2: enriquecerla NO es un
        // conflicto, es el paso normal V1 -> V2.
        if (item.existing && item.existing.contractVersion !== "v2") {
          return manifest("ENRICH_REQUIRED", "V1_TO_V2_ENRICH", candidate, item.existing, item.quota, "ENRICH", item.differences);
        }
        const diffs = new Set<string>(item.differences);
        if (diffs.has("FINANCIAL_DATA_PENDING")) {
          return manifest("ENRICH_REQUIRED", "FINANCIAL_DATA_PENDING", candidate, item.existing ?? null, item.quota, "ENRICH", item.differences);
        }
        if (["AMOUNT_MISMATCH", "PAID_AMOUNT_MISMATCH", "BALANCE_MISMATCH", "CURRENCY_MISMATCH", "FINANCIAL_STATUS_MISMATCH"].some((code) => diffs.has(code))) {
          return manifest("FINANCIAL_CONFLICT", "FINANCIAL_DIFFERENCE", candidate, item.existing ?? null, item.quota, "ENRICH", item.differences);
        }
        if (["DOCUMENT_MISMATCH", "PERIOD_MISMATCH"].some((code) => diffs.has(code))) {
          return manifest("UPDATE_REQUIRED", "DOCUMENT_OR_PERIOD_DIFFERENCE", candidate, item.existing ?? null, item.quota, "ENRICH", item.differences);
        }
        return manifest("ENRICH_REQUIRED", "V1_TO_V2_ENRICH", candidate, item.existing ?? null, item.quota, "ENRICH", item.differences);
      }
      if (item.action === "IDENTITY_CONFLICT") {
        const reason = item.reason ?? "";
        if (/nativa/i.test(reason)) return manifest("REQUIRES_REVIEW", "NATIVE_PROTECTED", candidate, item.existing ?? null, item.quota, item.action, item.differences);
        if (/otro codigo/i.test(reason)) return manifest("IDENTITY_REPAIR_REQUIRED", "CROSS_CODE_LABEL", candidate, item.existing ?? null, item.quota, item.action, item.differences);
        return manifest("AMBIGUOUS_IDENTITY", "IDENTITY_CONFLICT", candidate, item.existing ?? null, item.quota, item.action, item.differences);
      }
      return manifest("INSERT_REQUIRED", "MISSING_IN_TARGET", candidate, null, item.quota, item.action, item.differences);
    }
  } finally {
    await prisma.$disconnect();
  }
}

function manifest(category: Category, reason: string, candidate: QuotaCodeCandidate, row: AssociateQuotaRecord | null, quota: NormalizedQuota | null, action: string | null, differences: string[] | null): ManifestItem {
  const f = quota?.financial;
  return {
    category,
    reason,
    code: candidate.code,
    personId: candidate.personId,
    socPagIte: f?.socPagIte ?? row?.socPagIte ?? null,
    legacyKey: f?.legacyKey ?? row?.legacyKey ?? null,
    concept: quota?.concept ?? row?.concept ?? null,
    year: quota?.year ?? row?.year ?? null,
    quotaNumber: quota?.quotaNumber ?? row?.quotaNumber ?? null,
    currency: f?.currencyNormalized ?? quota?.currency ?? row?.currency ?? null,
    originalAmount: f?.originalAmount ?? row?.originalAmount ?? row?.amount ?? null,
    paidAmount: f?.paidAmount ?? row?.paidAmount ?? null,
    balanceAmount: f?.balanceAmount ?? row?.balanceAmount ?? null,
    existingId: row?.id ?? null,
    differences: differences ?? [],
    action: action ?? "NONE",
  };
}

function addMoneyCategory(acc: Accumulator, category: Category, quota: NormalizedQuota): void {
  const currency = financialCurrency(quota);
  const map = acc.byCategoryMoney[category] ?? (acc.byCategoryMoney[category] = {});
  addMoney(map, currency, quota.financial?.originalAmount ?? null, quota.financial?.paidAmount ?? null, quota.financial?.balanceAmount ?? null);
}
function addMoneyCategoryFromRecord(acc: Accumulator, category: Category, row: AssociateQuotaRecord): void {
  const map = acc.byCategoryMoney[category] ?? (acc.byCategoryMoney[category] = {});
  addMoney(map, row.currency, row.originalAmount ?? row.amount, row.paidAmount ?? null, row.balanceAmount ?? null);
}

function coverageField(category: Category): keyof Pick<CoverageRow, "matched" | "insertRequired" | "enrichRequired" | "updateRequired" | "identityRepair" | "safeReattribution" | "potentialDuplicate" | "financialConflict" | "requiresReview" | "sourceError"> {
  switch (category) {
    case "MATCH": return "matched";
    case "INSERT_REQUIRED": return "insertRequired";
    case "ENRICH_REQUIRED": return "enrichRequired";
    case "UPDATE_REQUIRED": return "updateRequired";
    case "IDENTITY_REPAIR_REQUIRED": return "identityRepair";
    case "SAFE_REATTRIBUTION": return "safeReattribution";
    case "POTENTIAL_DUPLICATE": return "potentialDuplicate";
    case "FINANCIAL_CONFLICT": return "financialConflict";
    case "SOURCE_ERROR": return "sourceError";
    case "UNLINKED_ASSOCIATE": return "requiresReview";
    case "AMBIGUOUS_IDENTITY": return "requiresReview";
    default: return "requiresReview";
  }
}

function mergeAccumulator(acc: Accumulator, result: { coverage: CoverageRow; items: ManifestItem[] }): void {
  bump(acc.byCodeStatus, result.coverage.status);
  for (const item of result.items) acc.counts[item.category] += 1;
}

function dedupeById(rows: AssociateQuotaRecord[]): AssociateQuotaRecord[] {
  const map = new Map<number, AssociateQuotaRecord>();
  for (const row of rows) map.set(row.id, row);
  return [...map.values()];
}

function bump(map: Record<string, number>, key: string): void {
  map[key] = (map[key] ?? 0) + 1;
}

function reviveAccumulator(saved: Accumulator): Accumulator {
  const acc = emptyAccumulator();
  Object.assign(acc, saved);
  for (const [k, v] of Object.entries(saved.sie ?? {})) acc.sie[k] = { ...v, original: BigInt(v.original), paid: BigInt(v.paid), balance: BigInt(v.balance) };
  for (const [cat, buckets] of Object.entries(saved.byCategoryMoney ?? {})) {
    acc.byCategoryMoney[cat] = {};
    for (const [cur, v] of Object.entries(buckets)) acc.byCategoryMoney[cat][cur] = { ...v, original: BigInt(v.original), paid: BigInt(v.paid), balance: BigInt(v.balance) };
  }
  return acc;
}

function buildSummary(acc: Accumulator, processedCodes: number, total: number, universe: unknown, args: Args) {
  return {
    generatedAt: new Date().toISOString(),
    mode: "PREVIEW",
    api: args.api,
    processedCodes,
    totalCodes: total,
    universe,
    counts: acc.counts,
    byCodeStatus: acc.byCodeStatus,
    asOf: { min: acc.asOfMin, max: acc.asOfMax },
    financial: { sieByCurrency: serializeMoney(acc.sie), byCategory: Object.fromEntries(Object.entries(acc.byCategoryMoney).map(([k, v]) => [k, serializeMoney(v)])) },
  };
}

function buildReconciliation(acc: Accumulator, localRows: AssociateQuotaRecord[]) {
  const localAmount = new Map<string, bigint>();
  const localOriginal = new Map<string, bigint>();
  const localPaid = new Map<string, bigint>();
  const localBalance = new Map<string, bigint>();
  let localV1 = 0;
  let localV2 = 0;
  for (const row of localRows) {
    if (row.contractVersion === "v2") localV2 += 1; else localV1 += 1;
    if (row.originalAmount != null) localOriginal.set(row.currency, (localOriginal.get(row.currency) ?? ZERO) + (toMinor(row.originalAmount) ?? ZERO));
    if (row.paidAmount != null) localPaid.set(row.currency, (localPaid.get(row.currency) ?? ZERO) + (toMinor(row.paidAmount) ?? ZERO));
    if (row.balanceAmount != null) localBalance.set(row.currency, (localBalance.get(row.currency) ?? ZERO) + (toMinor(row.balanceAmount) ?? ZERO));
    if (row.amount != null) localAmount.set(row.currency, (localAmount.get(row.currency) ?? ZERO) + (toMinor(row.amount) ?? ZERO));
  }
  const fmtMap = (map: Map<string, bigint>) => Object.fromEntries([...map.entries()].map(([k, v]) => [k, formatMinor(v)]));
  return {
    generatedAt: new Date().toISOString(),
    asOf: { min: acc.asOfMin, max: acc.asOfMax, sieSnapshot: "2026-05-25" },
    sie: { byCurrency: serializeMoney(acc.sie), byCategory: Object.fromEntries(Object.entries(acc.byCategoryMoney).map(([k, v]) => [k, serializeMoney(v)])) },
    local: {
      rows: localRows.length,
      v1: localV1,
      v2: localV2,
      amountByCurrency: fmtMap(localAmount),
      originalAmountByCurrency: fmtMap(localOriginal),
      paidAmountByCurrency: fmtMap(localPaid),
      balanceAmountByCurrency: fmtMap(localBalance),
    },
    byYear: acc.byYear,
    byCurrency: acc.byCurrency,
    byConcept: acc.byConcept,
    byFinancialStatus: acc.byFinancialStatus,
  };
}

async function runPool<T, R>(items: readonly T[], concurrency: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, async () => {
    while (true) {
      const current = cursor;
      cursor += 1;
      if (current >= items.length) return;
      results[current] = await worker(items[current]);
    }
  });
  await Promise.all(workers);
  return results;
}

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2), "utf8");
}

function assertLocalDatabase(url: string | undefined): void {
  if (!url) throw new Error("DATABASE_URL no configurada.");
  const parsed = new URL(url.replace(/^postgresql:/, "http:"));
  const host = parsed.hostname;
  const database = parsed.pathname.replace(/^\//, "");
  if (!["localhost", "127.0.0.1"].includes(host) || database !== "local_bd_afiliaciones") {
    throw new Error(`Destino no permitido: ${host}/${database}. Esta fase solo permite LOCAL.`);
  }
}

function databaseLabel(url: string | undefined): string {
  if (!url) return "unknown";
  try {
    const parsed = new URL(url.replace(/^postgresql:/, "http:"));
    return `${parsed.hostname}:${parsed.port || "5432"}${parsed.pathname}`;
  } catch {
    return "unknown";
  }
}

function readEnvValue(file: string, key: string): string | null {
  if (!existsSync(file)) return null;
  const line = readFileSync(file, "utf8").split(/\r?\n/).find((l) => l.startsWith(`${key}=`));
  return line ? line.slice(key.length + 1).replace(/^"|"$/g, "") : null;
}

main().catch((error) => {
  console.error(JSON.stringify({ status: "FAILED", message: error instanceof Error ? error.message : String(error) }));
  process.exitCode = 1;
});
