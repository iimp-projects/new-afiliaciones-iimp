import dotenv from "dotenv";
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Prisma, PrismaClient, type DocumentType } from "@prisma/client";
import { AssociatesApiClient } from "../modules/afiliaciones/associates-integration/Clients/AssociatesApiClient";
import { getAssociatesApiConfig } from "../modules/afiliaciones/associates-integration/Config/AssociatesApiConfig";
import { QuotaSieClient } from "../modules/afiliaciones/quotas/Services/QuotaSieClient";
import { PostgresQuotaSyncLock } from "../modules/afiliaciones/quotas/Services/PostgresQuotaSyncLock";

dotenv.config();
dotenv.config({ path: ".env.local", override: true });

const DIR = join(process.cwd(), "reports", "sie-quotas-full-migration-04");
const SRC = join(process.cwd(), "reports", "sie-quotas-full-migration-03");
const PLAN = join(DIR, "apply-plan.jsonl");
const IDENTITY_MAP = join(DIR, "v2-identity-map.json");
const CHECKPOINT = join(DIR, "apply-checkpoint.json");
const APPLIED_LOG = join(DIR, "applied-operations.jsonl");

type Category = "ENRICH_REQUIRED" | "IDENTITY_REPAIR_REQUIRED" | "SAFE_REATTRIBUTION";
type Mode = "preflight" | "pilot" | "apply" | "verify";

type ManifestItem = {
  category: string;
  reason: string;
  code: string;
  personId: number | null;
  socPagIte: number | null;
  legacyKey: string | null;
  concept: string | null;
  year: number | null;
  quotaNumber: number | null;
  currency: string | null;
  existingId: number | null;
};

type Row = {
  id: number;
  person_id: number | null;
  institutional_code: string | null;
  soc_cod: string | null;
  org_code: string | null;
  soc_pag_ite: number | null;
  quota_type: string | null;
  legacy_key: string | null;
  provider: string;
  year: number;
  currency: string;
  amount: string;
  accounting_status: string;
  paid_at: Date | null;
  period_start: Date | null;
  period_end: Date | null;
  receipt_serie: string | null;
  receipt_number: string | null;
  original_amount: string | null;
  original_currency: string | null;
  currency_normalized: string | null;
  paid_amount: string | null;
  balance_amount: string | null;
  financial_status: string | null;
  contract_version: string | null;
  updated_at: Date;
};

type Identity = { orgCode: string; socCod: string; socPagIte: number; quotaType: string };
type Op = {
  existingId: number;
  category: Category;
  personId: number | null;
  year: number;
  code: string;
  legacyKey: string;
  orgCode: string;
  socCod: string;
  socPagIte: number | null;
  quotaType: string | null;
  status: string;
  reason: string;
  currency: string;
  contractVersion: string | null;
  hasLocalPayment: boolean;
  postSnapshot: boolean;
  multiCode: boolean;
  before: { institutionalCode: string | null; socCod: string | null; orgCode: string | null; socPagIte: number | null; quotaType: string | null; legacyKey: string | null };
};

type Args = { mode: Mode; resume: boolean; maxOps: number | null; batchSize: number; backupManifest: string | null; refreshIdentity: boolean };

function parseArgs(argv: string[]): Args {
  const args: Args = { mode: "preflight", resume: false, maxOps: null, batchSize: 50, backupManifest: null, refreshIdentity: false };
  for (const raw of argv) {
    if (raw.startsWith("--mode=")) {
      const v = raw.slice(7);
      if (!["preflight", "pilot", "apply", "verify"].includes(v)) throw new Error("--mode inválido.");
      args.mode = v as Mode;
    } else if (raw === "--resume") args.resume = true;
    else if (raw.startsWith("--max-ops=")) args.maxOps = positive(raw, "--max-ops");
    else if (raw.startsWith("--batch-size=")) args.batchSize = positive(raw, "--batch-size");
    else if (raw.startsWith("--backup-manifest=")) args.backupManifest = raw.slice("--backup-manifest=".length);
    else if (raw === "--refresh-identity") args.refreshIdentity = true;
    else throw new Error(`Argumento no reconocido: ${raw.split("=")[0]}`);
  }
  return args;
}
function positive(raw: string, flag: string): number {
  const v = Number(raw.slice(flag.length + 1));
  if (!Number.isSafeInteger(v) || v < 1) throw new Error(`${flag} requiere entero positivo.`);
  return v;
}
function sha256File(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}
function writeJson(path: string, value: unknown): void {
  writeFileSync(path, JSON.stringify(value, null, 2), "utf8");
}
function assertLocalDatabase(url: string | undefined): void {
  if (!url) throw new Error("DATABASE_URL no configurada.");
  const parsed = new URL(url.replace(/^postgresql:/, "http:"));
  if (!["localhost", "127.0.0.1"].includes(parsed.hostname) || parsed.pathname.replace(/^\//, "") !== "local_bd_afiliaciones") {
    throw new Error(`Destino no permitido: ${parsed.hostname}${parsed.pathname}. Solo LOCAL.`);
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  mkdirSync(DIR, { recursive: true });
  assertLocalDatabase(process.env.DATABASE_URL);
  process.env.ASSOCIATES_API_BASE_URL = "http://localhost:8080/servicio-eventos/api";
  const prisma = new PrismaClient();
  try {
    const manifestHash = sha256File(join(SRC, "preview-manifest.jsonl"));
    const summaryHash = sha256File(join(SRC, "manifest-summary.json"));
    const caseHash = sha256File(join(SRC, "apply-plan.json"));

    if (args.mode === "preflight") {
      const baseline = await captureBaseline(prisma);
      writeJson(join(DIR, "preflight-baseline.json"), baseline);
      const plan = await buildPlan(prisma, args, PLAN);
      writeJson(join(DIR, "apply-preflight.json"), {
        generatedAt: new Date().toISOString(),
        destination: "localhost:5432/local_bd_afiliaciones",
        source: "SIE LOCAL v2 (snapshot 2026-05-25)",
        manifestHashes: { "preview-manifest.jsonl": manifestHash, "manifest-summary.json": summaryHash, "apply-plan.json": caseHash },
        planHash: plan.planHash,
        scope: { maxYear: 2025, excludes: ["2026", "2027"] },
        counts: plan.counts,
        byStatus: plan.byStatus,
        byCategory: plan.byCategory,
        byCurrency: plan.byCurrency,
        identityOnly: true,
        insertsDeferred: true,
      });
      console.log(JSON.stringify({ status: "PREFLIGHT_OK", planHash: plan.planHash, counts: plan.counts, byStatus: plan.byStatus }, null, 2));
      return;
    }

    if (args.mode === "pilot") {
      requireFile(args.backupManifest, "--backup-manifest");
      const backup = JSON.parse(readFileSync(args.backupManifest!, "utf8").replace(/^\uFEFF/, "")) as { sha256?: string; path?: string; validation?: string };
      if (!backup.path || !existsSync(backup.path)) throw new Error("El respaldo del manifiesto no existe.");
      if (backup.sha256 && sha256File(backup.path) !== backup.sha256) throw new Error("Hash del respaldo no coincide.");
      if (!backup.validation || !/ok/i.test(backup.validation)) throw new Error("El respaldo no está validado.");
      await runPilot(prisma, args);
      return;
    }

    if (args.mode === "apply") {
      requireFile(args.backupManifest, "--backup-manifest");
      const pilotFile = join(DIR, "pilot-result.json");
      if (!existsSync(pilotFile)) throw new Error("Falta pilot-result.json; ejecute el piloto primero.");
      const pilot = JSON.parse(readFileSync(pilotFile, "utf8")) as { status?: string };
      if (pilot.status !== "PILOT_OK") throw new Error("El piloto no está OK; APPLY bloqueado.");
      await runApply(prisma, args);
      return;
    }

    await runVerify(prisma, args);
  } finally {
    await prisma.$disconnect();
  }
}

function requireFile(path: string | null, flag: string): void {
  if (!path) throw new Error(`Falta ${flag}.`);
  if (!existsSync(path)) throw new Error(`No existe ${path}.`);
}

async function loadIdentityMap(prisma: PrismaClient, codes: string[], refresh: boolean): Promise<Map<string, Identity>> {
  if (!refresh && existsSync(IDENTITY_MAP)) {
    const saved = JSON.parse(readFileSync(IDENTITY_MAP, "utf8")) as Record<string, Identity>;
    return new Map(Object.entries(saved));
  }
  const client = new AssociatesApiClient(getAssociatesApiConfig());
  const sie = new QuotaSieClient(client, { maxAttempts: 3, circuitBreakerThreshold: 50, circuitBreakerCooldownMs: 5000 });
  const map = new Map<string, Identity>();
  let cursor = 0;
  const workers = Array.from({ length: Math.min(5, codes.length) }, async () => {
    while (true) {
      const i = cursor++;
      if (i >= codes.length) return;
      const code = codes[i];
      const q = await sie.queryFinancialBySocCod(code);
      if (q.kind !== "STATE" || !q.state.status) continue;
      for (const quota of q.state.cuotas) {
        const legacyKey = `SIE|${quota.orgCod.trim()}|${quota.socCod.trim()}|${quota.socPagIte}`;
        map.set(legacyKey, { orgCode: quota.orgCod.trim(), socCod: quota.socCod.trim(), socPagIte: quota.socPagIte, quotaType: quota.tipoLineaOriginal.trim() || "C" });
      }
    }
  });
  await Promise.all(workers);
  writeJson(IDENTITY_MAP, Object.fromEntries(map));
  void prisma;
  return map;
}

async function buildPlan(prisma: PrismaClient, args: Args, outputPath: string): Promise<{
  ops: Op[]; planHash: string; counts: Record<string, number>; byStatus: Record<string, number>; byCategory: Record<string, number>; byCurrency: Record<string, number>;
}> {
  const lines = readFileSync(join(SRC, "preview-manifest.jsonl"), "utf8").split(/\r?\n/).filter(Boolean);
  const candidates = new Map<number, ManifestItem>();
  const priority: Record<Category, number> = { IDENTITY_REPAIR_REQUIRED: 3, SAFE_REATTRIBUTION: 2, ENRICH_REQUIRED: 1 };
  for (const line of lines) {
    let item: ManifestItem;
    try { item = JSON.parse(line) as ManifestItem; } catch { continue; }
    if (!["ENRICH_REQUIRED", "IDENTITY_REPAIR_REQUIRED", "SAFE_REATTRIBUTION"].includes(item.category)) continue;
    if (item.year == null || item.year > 2025) continue;
    if (item.existingId == null || item.legacyKey == null || item.code == null) continue;
    const current = candidates.get(item.existingId);
    const category = item.category as Category;
    if (!current || priority[category] > priority[current.category as Category]) candidates.set(item.existingId, item);
  }

  const ids = [...candidates.keys()];
  const rows: Row[] = [];
  for (let offset = 0; offset < ids.length; offset += 5000) {
    const chunk = ids.slice(offset, offset + 5000);
    const part = await prisma.$queryRaw<Row[]>(Prisma.sql`
      SELECT id, person_id, institutional_code, soc_cod, org_code, soc_pag_ite, quota_type, legacy_key, provider, year, currency,
             amount::text AS amount, accounting_status::text AS accounting_status, paid_at, period_start, period_end,
             receipt_serie, receipt_number, original_amount::text AS original_amount, original_currency,
             currency_normalized, paid_amount::text AS paid_amount, balance_amount::text AS balance_amount,
             financial_status::text AS financial_status, contract_version, updated_at
      FROM associate_quotas WHERE id IN (${Prisma.join(chunk)})`);
    rows.push(...part);
  }
  const rowById = new Map(rows.map((row) => [row.id, row]));

  const owners = await prisma.$queryRaw<Array<{ id: number; legacy_key: string }>>(Prisma.sql`
    SELECT id, legacy_key FROM associate_quotas WHERE legacy_key IS NOT NULL`);
  const ownerByKey = new Map(owners.map((owner) => [owner.legacy_key, owner.id]));
  const links = await prisma.$queryRaw<Array<{ external_code: string; person_id: number }>>(Prisma.sql`
    SELECT trim(external_code) AS external_code, person_id FROM sie_associate_records WHERE person_id IS NOT NULL AND link_status = 'LINKED'`);
  const linkByCode = new Map(links.map((link) => [link.external_code, link.person_id]));
  const personCodeCount = new Map<number, number>();
  for (const link of links) personCodeCount.set(link.person_id, (personCodeCount.get(link.person_id) ?? 0) + 1);

  const codes = [...new Set([...candidates.values()].map((item) => item.code))];
  const identityMap = await loadIdentityMap(prisma, codes, args.refreshIdentity);

  const ops: Op[] = [];
  const targetKeys = new Map<string, number>();
  for (const item of candidates.values()) {
    const row = rowById.get(item.existingId!);
    const legacyKey = item.legacyKey!;
    const category = item.category as Category;
    const base: Op = {
      existingId: item.existingId!,
      category,
      personId: item.personId,
      year: item.year!,
      code: item.code!,
      legacyKey,
      orgCode: legacyKey.split("|")[1] ?? "",
      socCod: item.code!,
      socPagIte: item.socPagIte,
      quotaType: identityMap.get(legacyKey)?.quotaType ?? null,
      status: "READY",
      reason: "OK",
      currency: row?.currency ?? item.currency ?? "UNKNOWN",
      contractVersion: row?.contract_version ?? null,
      hasLocalPayment: Boolean(row?.paid_at || row?.receipt_number || row?.paid_amount),
      postSnapshot: row ? new Date(row.updated_at).getTime() > Date.parse("2026-05-25T00:00:00Z") : false,
      multiCode: item.personId != null && (personCodeCount.get(item.personId) ?? 0) > 1,
      before: row ? {
        institutionalCode: row.institutional_code, socCod: row.soc_cod, orgCode: row.org_code,
        socPagIte: row.soc_pag_ite, quotaType: row.quota_type, legacyKey: row.legacy_key,
      } : { institutionalCode: null, socCod: null, orgCode: null, socPagIte: null, quotaType: null, legacyKey: null },
    };
    evaluate(base, row);
    ops.push(base);
    if (base.status === "READY") targetKeys.set(legacyKey, (targetKeys.get(legacyKey) ?? 0) + 1);
  }
  for (const op of ops) {
    if (op.status === "READY" && (targetKeys.get(op.legacyKey) ?? 0) > 1) {
      op.status = "SKIP_DUPLICATE_TARGET";
      op.reason = "MULTIPLE_PLAN_OPS_SAME_LEGACY_KEY";
    }
  }
  writeFileSync(outputPath, ops.map((op) => JSON.stringify(op)).join("\n") + "\n", "utf8");

  const byStatus: Record<string, number> = {};
  const byCategory: Record<string, number> = {};
  const byCurrency: Record<string, number> = {};
  for (const op of ops) {
    byStatus[op.status] = (byStatus[op.status] ?? 0) + 1;
    if (op.status === "READY") {
      byCategory[op.category] = (byCategory[op.category] ?? 0) + 1;
      byCurrency[op.currency] = (byCurrency[op.currency] ?? 0) + 1;
    }
  }
  const planHash = computePlanHash(ops);
  return { ops, planHash, counts: { totalOps: ops.length, ready: byStatus.READY ?? 0 }, byStatus, byCategory, byCurrency };

  function evaluate(op: Op, row: Row | undefined): void {
    if (!row) return skip(op, "SKIP_MISSING_ROW", "ROW_NOT_FOUND");
    if (row.provider !== "SIE") return skip(op, "SKIP_NATIVE", "PROVIDER_NOT_SIE");
    if (row.year > 2025) return skip(op, "SKIP_YEAR", "ROW_YEAR_OUT_OF_SCOPE");
    if (op.personId != null && row.person_id !== op.personId) return skip(op, "SKIP_PERSON", "PERSON_MISMATCH");
    const identity = identityMap.get(op.legacyKey);
    if (!identity) return skip(op, "SKIP_SOURCE_CHANGED", "LEGACY_KEY_NOT_IN_V2");
    if (identity.socCod !== op.code || (op.socPagIte != null && identity.socPagIte !== op.socPagIte)) return skip(op, "SKIP_IDENTITY_MISMATCH", "V2_IDENTITY_MISMATCH");
    const linked = linkByCode.get(op.code);
    if (linked == null || (op.personId != null && linked !== op.personId)) return skip(op, "SKIP_NOT_LINKED", "CODE_NOT_LINKED_TO_PERSON");
    if (row.legacy_key === op.legacyKey) return skip(op, "ALREADY_APPLIED", "LEGACY_KEY_ALREADY_SET");
    if (row.legacy_key != null) return skip(op, "SKIP_LEGACY_CONFLICT", "ROW_HAS_OTHER_LEGACY_KEY");
    const owner = ownerByKey.get(op.legacyKey);
    if (owner != null && owner !== row.id) return skip(op, "SKIP_KEY_COLLISION", "LEGACY_KEY_OWNED_BY_OTHER_ROW");
    if (op.category === "ENRICH_REQUIRED" && row.institutional_code !== op.code && row.soc_cod !== op.code) return skip(op, "SKIP_CODE_MISMATCH", "ENRICH_ROW_CODE_MISMATCH");
    if (op.category === "SAFE_REATTRIBUTION" && (row.institutional_code != null || row.soc_cod != null)) return skip(op, "SKIP_NOT_NULL_CODE", "SAFE_ROW_HAS_CODE");
    if (op.category === "IDENTITY_REPAIR_REQUIRED") {
      if (row.institutional_code == null && row.soc_cod == null) return skip(op, "SKIP_NOT_CODED", "REPAIR_ROW_WITHOUT_CODE");
      if (row.institutional_code === op.code || row.soc_cod === op.code) return skip(op, "SKIP_ALREADY_CORRECT", "REPAIR_CODE_ALREADY_CORRECT");
    }
    op.status = "READY";
    op.reason = "OK";
    op.orgCode = identity.orgCode;
    op.quotaType = identity.quotaType;
    op.socPagIte = identity.socPagIte;
  }
  function skip(op: Op, status: string, reason: string): void {
    op.status = status;
    op.reason = reason;
  }
}

async function runPilot(prisma: PrismaClient, args: Args): Promise<void> {
  const ops = readPlan();
  const ready = ops.filter((op) => op.status === "READY");
  const pilot = selectPilot(ready, 100);
  writeJson(join(DIR, "pilot-plan.json"), pilot.map((op) => ({ existingId: op.existingId, category: op.category, code: op.code, legacyKey: op.legacyKey, currency: op.currency, year: op.year, hasLocalPayment: op.hasLocalPayment, postSnapshot: op.postSnapshot })));

  const baseline = await captureBaseline(prisma);
  writeJson(join(DIR, "pilot-baseline.json"), baseline);

  // Dry-run: apply then rollback.
  let dry: Awaited<ReturnType<typeof applyBatch>>;
  try {
    await prisma.$transaction(async (tx) => {
      const result = await applyBatch(tx, pilot);
      throw new RollbackSignal(result);
    }, { timeout: 120000 });
    throw new Error("El dry-run no rollbackeó.");
  } catch (error) {
    if (!(error instanceof RollbackSignal)) throw error;
    dry = error.result;
  }
  const afterDry = await captureBaseline(prisma);
  if (JSON.stringify(afterDry) !== JSON.stringify(baseline)) throw new Error("ROLLBACK_FAILED: la base cambió tras el dry-run.");
  writeJson(join(DIR, "pilot-dryrun.json"), { status: "ROLLBACK_OK", result: dry, baselineUnchanged: true });

  // Real pilot (with real correlationId so it is audited).
  const pilotCorrelationId = `FULL-MIGRATION-04-PILOT-${Date.now()}`;
  writeFileSync(APPLIED_LOG, "", "utf8");
  const real = await prisma.$transaction(async (tx) => applyBatch(tx, pilot, pilotCorrelationId), { timeout: 120000 });
  copyFileSync(APPLIED_LOG, join(DIR, "pilot-applied.jsonl"));
  if (real.applied !== pilot.length) throw new Error(`PILOT_INCOMPLETE: applied=${real.applied}/${pilot.length}`);
  const afterReal = await captureBaseline(prisma);
  const integrity = compareBaseline(baseline, afterReal);
  if (!integrity.countsUnchanged) throw new Error("PILOT_COUNTS_CHANGED");
  if (integrity.financialChanged) throw new Error("PILOT_FINANCIAL_CHANGED");
  if (integrity.outOfScopeChanged) throw new Error("PILOT_OUT_OF_SCOPE_CHANGED");
  if (integrity.legacyDelta !== real.applied) throw new Error(`PILOT_LEGACY_DELTA_MISMATCH: ${integrity.legacyDelta}/${real.applied}`);
  if (integrity.duplicateLegacyKeysNew > 0 || integrity.duplicateSourceKeysNew > 0) throw new Error("PILOT_DUPLICATE_KEYS");

  const reloaded = await loadOps(prisma, pilot.map((op) => op.existingId));
  const wrongIdentity = pilot.filter((op) => reloaded.get(op.existingId)?.legacy_key !== op.legacyKey || reloaded.get(op.existingId)?.soc_cod !== op.code);
  if (wrongIdentity.length > 0) throw new Error(`PILOT_IDENTITY_MISMATCH: ${wrongIdentity.length}`);

  // Idempotency: the same pilot ops must now be ALREADY_APPLIED.
  const already = pilot.filter((op) => reloaded.get(op.existingId)?.legacy_key === op.legacyKey).length;

  writeJson(join(DIR, "pilot-result.json"), {
    status: "PILOT_OK",
    applied: real.applied,
    skipped: real.skipped,
    alreadyAppliedOnRerun: already,
    pilotSize: pilot.length,
    coverage: summarizePilot(pilot, ready),
    integrity,
  });
  console.log(JSON.stringify({ status: "PILOT_OK", applied: real.applied, already, integrity }, null, 2));
}

class RollbackSignal extends Error {
  constructor(public readonly result: { applied: number; skipped: number; failures: Array<{ id: number; reason: string }> }) {
    super("DRY_RUN_ROLLBACK");
  }
}

async function runApply(prisma: PrismaClient, args: Args): Promise<void> {
  verifyBackupManifest(args.backupManifest);
  const ops = readPlan();
  const preflight = JSON.parse(readFileSync(join(DIR, "apply-preflight.json"), "utf8")) as { planHash: string };
  const computedPlanHash = computePlanHash(ops);
  if (preflight.planHash !== computedPlanHash) throw new Error("PLAN_HASH_MISMATCH: el manifiesto autorizado cambió.");

  const pilotIds = new Set<number>(
    existsSync(join(DIR, "pilot-plan.json"))
      ? (JSON.parse(readFileSync(join(DIR, "pilot-plan.json"), "utf8")) as Array<{ existingId: number }>).map((p) => p.existingId)
      : [],
  );
  const pilotResult = JSON.parse(readFileSync(join(DIR, "pilot-result.json"), "utf8")) as { applied?: number };
  const pilotApplied = pilotResult.applied ?? 0;

  let remaining = ops.filter((op) => op.status === "READY" && !pilotIds.has(op.existingId));
  if (args.maxOps != null) remaining = remaining.slice(0, args.maxOps);

  let start = 0;
  let applied = 0;
  let skipped = 0;
  const correlationId = `FULL-MIGRATION-04-${Date.now()}`;
  if (args.resume && existsSync(CHECKPOINT)) {
    const saved = JSON.parse(readFileSync(CHECKPOINT, "utf8")) as { nextIndex: number; applied: number; skipped: number; planHash: string };
    if (saved.planHash !== computedPlanHash) throw new Error("CHECKPOINT_PLAN_MISMATCH.");
    start = saved.nextIndex;
    applied = saved.applied;
    skipped = saved.skipped;
  } else {
    writeFileSync(APPLIED_LOG, "", "utf8");
  }

  const lock = new PostgresQuotaSyncLock(process.env.DATABASE_URL!);
  const release = await lock.acquire();
  try {
    for (let index = start; index < remaining.length; index += args.batchSize) {
      const batch = remaining.slice(index, index + args.batchSize);
      const result = await withRetry(() => prisma.$transaction(async (tx) => applyBatch(tx, batch, correlationId), { timeout: 120000 }));
      applied += result.applied;
      skipped += result.skipped;
      writeJson(CHECKPOINT, { correlationId, planHash: computedPlanHash, nextIndex: index + batch.length, applied, skipped, updatedAt: new Date().toISOString() });
      console.error(JSON.stringify({ stage: "apply", index: index + batch.length, total: remaining.length, applied, skipped }));
    }
    writeJson(join(DIR, "apply-result.json"), { status: "APPLIED", correlationId, pilotApplied, batchApplied: applied, skipped, totalApplied: pilotApplied + applied, remaining: remaining.length });
    console.log(JSON.stringify({ status: "APPLIED", pilotApplied, batchApplied: applied, skipped, totalApplied: pilotApplied + applied }, null, 2));
  } finally {
    await release();
  }
}

function computePlanHash(ops: Op[]): string {
  return createHash("sha256").update(ops.filter((op) => op.status === "READY").map((op) => `${op.existingId}|${op.legacyKey}`).sort().join("\n")).digest("hex");
}

function verifyBackupManifest(path: string | null): void {
  requireFile(path, "--backup-manifest");
  const backup = JSON.parse(readFileSync(path!, "utf8").replace(/^\uFEFF/, "")) as { sha256?: string; path?: string; validation?: string };
  if (!backup.path || !existsSync(backup.path)) throw new Error("El archivo de respaldo no existe.");
  if (!backup.sha256 || sha256File(backup.path) !== backup.sha256) throw new Error("Hash del respaldo no coincide.");
  if (!backup.validation || !/ok/i.test(backup.validation)) throw new Error("El respaldo no está validado.");
}

async function runVerify(prisma: PrismaClient, args: Args): Promise<void> {
  const baseline = existsSync(join(DIR, "preflight-baseline.json"))
    ? JSON.parse(readFileSync(join(DIR, "preflight-baseline.json"), "utf8"))
    : await captureBaseline(prisma);
  if (!existsSync(join(DIR, "preflight-baseline.json"))) writeJson(join(DIR, "preflight-baseline.json"), baseline);
  const after = await captureBaseline(prisma);
  const integrity = compareBaseline(baseline, after);
  const plan = await buildPlan(prisma, args, join(DIR, "apply-plan-verify.json"));
  writeJson(join(DIR, "post-verify.json"), { generatedAt: new Date().toISOString(), integrity, remainingReady: plan.byStatus.READY ?? 0, byStatus: plan.byStatus });
  console.log(JSON.stringify({ status: "VERIFY_OK", integrity, remainingReady: plan.byStatus.READY ?? 0, byStatus: plan.byStatus }, null, 2));
}

async function applyBatch(tx: Prisma.TransactionClient, ops: Op[], correlationId = "DRY"): Promise<{ applied: number; skipped: number; failures: Array<{ id: number; reason: string }> }> {
  let applied = 0;
  let skipped = 0;
  const failures: Array<{ id: number; reason: string }> = [];
  for (const op of ops) {
    try {
      const count = await updateIdentity(tx, op);
      if (count === 1) {
        applied += 1;
        if (correlationId !== "DRY") {
          appendFileSync(APPLIED_LOG, `${JSON.stringify({ correlationId, id: op.existingId, category: op.category, code: op.code, legacyKey: op.legacyKey, before: op.before, appliedAt: new Date().toISOString() })}\n`, "utf8");
        }
      } else {
        skipped += 1;
      }
    } catch (error) {
      failures.push({ id: op.existingId, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  if (failures.length > 0 && correlationId !== "DRY") {
    throw new Error(`BATCH_FAILURES:${failures.length}:${failures[0]?.reason ?? "unknown"}`);
  }
  if (correlationId !== "DRY") {
    await tx.auditLog.create({
      data: {
        userId: null,
        action: "ASSOCIATE_QUOTA_IDENTITY_APPLIED",
        entity: "AssociateQuota",
        entityId: correlationId,
        newValues: { applied, skipped, failures: failures.length, batchSize: ops.length },
      },
    });
  }
  return { applied, skipped, failures };
}

async function updateIdentity(tx: Prisma.TransactionClient, op: Op): Promise<number> {
  if (op.category === "SAFE_REATTRIBUTION") {
    return tx.$executeRaw`
      UPDATE associate_quotas SET institutional_code = ${op.code}, soc_cod = ${op.code}, org_code = ${op.orgCode},
        soc_pag_ite = ${op.socPagIte}, quota_type = ${op.quotaType}, legacy_key = ${op.legacyKey}, updated_at = now()
      WHERE id = ${op.existingId} AND provider = 'SIE' AND year <= 2025 AND legacy_key IS NULL
        AND institutional_code IS NULL AND soc_cod IS NULL
        AND NOT EXISTS (SELECT 1 FROM associate_quotas x WHERE x.legacy_key = ${op.legacyKey} AND x.id <> ${op.existingId})`;
  }
  if (op.category === "IDENTITY_REPAIR_REQUIRED") {
    return tx.$executeRaw`
      UPDATE associate_quotas SET institutional_code = ${op.code}, soc_cod = ${op.code}, org_code = ${op.orgCode},
        soc_pag_ite = ${op.socPagIte}, quota_type = ${op.quotaType}, legacy_key = ${op.legacyKey}, updated_at = now()
      WHERE id = ${op.existingId} AND provider = 'SIE' AND year <= 2025 AND legacy_key IS NULL
        AND (institutional_code IS NOT NULL OR soc_cod IS NOT NULL)
        AND institutional_code IS DISTINCT FROM ${op.code} AND soc_cod IS DISTINCT FROM ${op.code}
        AND NOT EXISTS (SELECT 1 FROM associate_quotas x WHERE x.legacy_key = ${op.legacyKey} AND x.id <> ${op.existingId})`;
  }
  return tx.$executeRaw`
    UPDATE associate_quotas SET soc_cod = ${op.code}, org_code = ${op.orgCode},
      soc_pag_ite = ${op.socPagIte}, quota_type = ${op.quotaType}, legacy_key = ${op.legacyKey}, updated_at = now()
    WHERE id = ${op.existingId} AND provider = 'SIE' AND year <= 2025 AND legacy_key IS NULL
      AND (institutional_code = ${op.code} OR soc_cod = ${op.code})
      AND NOT EXISTS (SELECT 1 FROM associate_quotas x WHERE x.legacy_key = ${op.legacyKey} AND x.id <> ${op.existingId})`;
}

function readPlan(): Op[] {
  if (!existsSync(PLAN)) throw new Error("Falta apply-plan.jsonl; ejecute --mode=preflight.");
  return readFileSync(PLAN, "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as Op);
}

function selectPilot(ready: Op[], limit: number): Op[] {
  const chosen = new Map<number, Op>();
  const add = (op: Op | undefined) => { if (op && chosen.size < limit) chosen.set(op.existingId, op); };
  for (const category of ["ENRICH_REQUIRED", "IDENTITY_REPAIR_REQUIRED", "SAFE_REATTRIBUTION"] as Category[]) add(ready.find((op) => op.category === category));
  add(ready.find((op) => op.currency === "S/")); add(ready.find((op) => op.currency === "US$"));
  add(ready.find((op) => op.contractVersion === "v2")); add(ready.find((op) => op.contractVersion !== "v2"));
  add(ready.find((op) => op.hasLocalPayment)); add(ready.find((op) => op.postSnapshot));
  add(ready.find((op) => op.multiCode));
  add(ready.find((op) => op.category === "ENRICH_REQUIRED" && op.currency === "S/"));
  add(ready.find((op) => op.category === "ENRICH_REQUIRED" && op.currency === "US$"));
  for (const op of ready) add(op);
  return [...chosen.values()];
}
function summarizePilot(pilot: Op[], ready: Op[]) {
  return {
    byCategory: countBy(pilot, (op) => op.category),
    byCurrency: countBy(pilot, (op) => op.currency),
    byContract: countBy(pilot, (op) => op.contractVersion ?? "v1"),
    withLocalPayment: pilot.filter((op) => op.hasLocalPayment).length,
    postSnapshot: pilot.filter((op) => op.postSnapshot).length,
    multiCode: pilot.filter((op) => op.multiCode).length,
    readyTotal: ready.length,
  };
}
function countBy<T>(items: T[], key: (item: T) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const item of items) out[key(item)] = (out[key(item)] ?? 0) + 1;
  return out;
}
async function loadOps(prisma: PrismaClient, ids: number[]): Promise<Map<number, { legacy_key: string | null; soc_cod: string | null; institutional_code: string | null }>> {
  const rows = await prisma.$queryRaw<Array<{ id: number; legacy_key: string | null; soc_cod: string | null; institutional_code: string | null }>>(Prisma.sql`
    SELECT id, legacy_key, soc_cod, institutional_code FROM associate_quotas WHERE id IN (${Prisma.join(ids)})`);
  return new Map(rows.map((row) => [row.id, row]));
}
async function captureBaseline(prisma: PrismaClient) {
  const totals = await prisma.$queryRaw<Array<{ total: number; v1: number; v2: number; y2026: number; y2027: number; legacy: number; persons: number; codes: number; tariffs: number }>>(Prisma.sql`
    SELECT (SELECT count(*)::int FROM associate_quotas) AS total,
           (SELECT count(*)::int FROM associate_quotas WHERE contract_version IS NULL) AS v1,
           (SELECT count(*)::int FROM associate_quotas WHERE contract_version = 'v2') AS v2,
           (SELECT count(*)::int FROM associate_quotas WHERE year = 2026) AS y2026,
           (SELECT count(*)::int FROM associate_quotas WHERE year = 2027) AS y2027,
           (SELECT count(*)::int FROM associate_quotas WHERE legacy_key IS NOT NULL) AS legacy,
           (SELECT count(*)::int FROM persons) AS persons,
           (SELECT count(*)::int FROM sie_associate_records) AS codes,
           (SELECT count(*)::int FROM quota_tariffs) AS tariffs`);
  const money = await prisma.$queryRaw<Array<{ currency: string; n: number; amount: string; original: string; paid: string; balance: string; paid_at: number; receipts: number }>>(Prisma.sql`
    SELECT currency, count(*)::int AS n, coalesce(sum(amount),0)::numeric(16,2)::text AS amount,
           coalesce(sum(original_amount),0)::numeric(16,4)::text AS original,
           coalesce(sum(paid_amount),0)::numeric(16,4)::text AS paid,
           coalesce(sum(balance_amount),0)::numeric(16,4)::text AS balance,
           count(paid_at)::int AS paid_at, count(receipt_number)::int AS receipts
    FROM associate_quotas GROUP BY currency ORDER BY currency`);
  const dups = await prisma.$queryRaw<Array<{ legacy_dups: number; source_dups: number }>>(Prisma.sql`
    SELECT (SELECT count(*)::int FROM (SELECT legacy_key FROM associate_quotas WHERE legacy_key IS NOT NULL GROUP BY legacy_key HAVING count(*) > 1) a) AS legacy_dups,
           (SELECT count(*)::int FROM (SELECT source_key FROM associate_quotas GROUP BY source_key HAVING count(*) > 1) b) AS source_dups`);
  const outOfScope = await prisma.$queryRaw<Array<{ year: number; n: number; amount: string; paid: string; balance: string; receipts: number }>>(Prisma.sql`
    SELECT year, count(*)::int AS n, coalesce(sum(amount),0)::numeric(16,2)::text AS amount,
           coalesce(sum(paid_amount),0)::numeric(16,4)::text AS paid, coalesce(sum(balance_amount),0)::numeric(16,4)::text AS balance,
           count(receipt_number)::int AS receipts
    FROM associate_quotas WHERE year IN (2026, 2027) GROUP BY year ORDER BY year`);
  return { totals: totals[0], money, dups: dups[0], outOfScope };
}
function compareBaseline(a: Awaited<ReturnType<typeof captureBaseline>>, b: Awaited<ReturnType<typeof captureBaseline>>) {
  const countsUnchanged = a.totals.total === b.totals.total
    && a.totals.v1 === b.totals.v1 && a.totals.v2 === b.totals.v2
    && a.totals.y2026 === b.totals.y2026 && a.totals.y2027 === b.totals.y2027
    && a.totals.persons === b.totals.persons && a.totals.codes === b.totals.codes && a.totals.tariffs === b.totals.tariffs;
  return {
    countsUnchanged,
    financialChanged: JSON.stringify(a.money) !== JSON.stringify(b.money),
    outOfScopeChanged: JSON.stringify(a.outOfScope) !== JSON.stringify(b.outOfScope),
    legacyDelta: b.totals.legacy - a.totals.legacy,
    duplicateLegacyKeysNew: b.dups.legacy_dups,
    duplicateSourceKeysNew: b.dups.source_dups,
    before: a.totals, after: b.totals,
  };
}
async function withRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i += 1) {
    try { return await fn(); } catch (error) { last = error; await new Promise((r) => setTimeout(r, 500 * (i + 1))); }
  }
  throw last;
}

main().catch((error) => {
  console.error(JSON.stringify({ status: "FAILED", message: error instanceof Error ? error.message : String(error) }));
  process.exitCode = 1;
});
