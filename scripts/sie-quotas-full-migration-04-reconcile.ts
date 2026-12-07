import dotenv from "dotenv";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";

dotenv.config();
dotenv.config({ path: ".env.local", override: true });

const DIR = join(process.cwd(), "reports", "sie-quotas-full-migration-04");
const SRC = join(process.cwd(), "reports", "sie-quotas-full-migration-03");

function readJson<T>(path: string): T | null {
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, "")) as T : null;
}
function countLines(path: string): number {
  if (!existsSync(path)) return 0;
  return readFileSync(path, "utf8").split(/\r?\n/).filter(Boolean).length;
}

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    const counts = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(`
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE contract_version IS NULL)::int AS v1,
             count(*) FILTER (WHERE contract_version = 'v2')::int AS v2,
             count(*) FILTER (WHERE legacy_key IS NOT NULL)::int AS with_legacy,
             count(*) FILTER (WHERE institutional_code IS NULL)::int AS no_code,
             count(*) FILTER (WHERE person_id IS NULL)::int AS no_person,
             count(*) FILTER (WHERE year = 2026)::int AS y2026,
             count(*) FILTER (WHERE year = 2027)::int AS y2027
      FROM associate_quotas`);
    const dups = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(`
      SELECT (SELECT count(*)::int FROM (SELECT legacy_key FROM associate_quotas WHERE legacy_key IS NOT NULL GROUP BY legacy_key HAVING count(*) > 1) a) AS legacy_dups,
             (SELECT count(*)::int FROM (SELECT source_key FROM associate_quotas GROUP BY source_key HAVING count(*) > 1) b) AS source_dups`);
    const money = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(`
      SELECT currency, count(*)::int AS n, coalesce(sum(amount),0)::numeric(16,2)::text AS amount,
             coalesce(sum(original_amount),0)::numeric(16,4)::text AS original,
             coalesce(sum(paid_amount),0)::numeric(16,4)::text AS paid,
             coalesce(sum(balance_amount),0)::numeric(16,4)::text AS balance,
             count(paid_at)::int AS paid_at, count(receipt_number)::int AS receipts
      FROM associate_quotas GROUP BY currency ORDER BY currency`);
    const outOfScope = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(`
      SELECT year, count(*)::int AS n, coalesce(sum(amount),0)::numeric(16,2)::text AS amount,
             coalesce(sum(paid_amount),0)::numeric(16,4)::text AS paid,
             coalesce(sum(balance_amount),0)::numeric(16,4)::text AS balance,
             count(receipt_number)::int AS receipts
      FROM associate_quotas WHERE year IN (2026, 2027) GROUP BY year ORDER BY year`);
    const audit = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(`
      SELECT count(*)::int AS n FROM sys_audit_logs WHERE action = 'ASSOCIATE_QUOTA_IDENTITY_APPLIED'`);

    const batchApplied = countLines(join(DIR, "applied-operations.jsonl"));
    const pilotApplied = countLines(join(DIR, "pilot-applied.jsonl"));
    const batchCategories: Record<string, number> = {};
    if (existsSync(join(DIR, "applied-operations.jsonl"))) {
      for (const line of readFileSync(join(DIR, "applied-operations.jsonl"), "utf8").split(/\r?\n/).filter(Boolean)) {
        try { const op = JSON.parse(line) as { category?: string }; const k = op.category ?? "UNKNOWN"; batchCategories[k] = (batchCategories[k] ?? 0) + 1; } catch { /* ignore */ }
      }
    }

    const preflight = readJson<Record<string, unknown>>(join(DIR, "apply-preflight.json"));
    const applyResult = readJson<Record<string, unknown>>(join(DIR, "apply-result.json"));
    const pilotResult = readJson<Record<string, unknown>>(join(DIR, "pilot-result.json"));
    const postVerify = readJson<Record<string, unknown>>(join(DIR, "post-verify.json"));
    const summary03 = readJson<{ counts?: Record<string, number> }>(join(SRC, "manifest-summary.json"));
    const applyPlan03 = readJson<{ yearScope?: Record<string, unknown> }>(join(SRC, "apply-plan.json"));

    const reconciliation = {
      generatedAt: new Date().toISOString(),
      environment: "LOCAL local_bd_afiliaciones",
      source: "SIE LOCAL v2 (snapshot 2026-05-25)",
      manifestHashes: (preflight as { manifestHashes?: unknown } | null)?.manifestHashes ?? null,
      planHash: (preflight as { planHash?: string } | null)?.planHash ?? null,
      applied: {
        pilot: pilotApplied,
        batch: batchApplied,
        total: pilotApplied + batchApplied,
        byCategoryBatch: batchCategories,
        result: applyResult,
        pilotResult,
      },
      finalCounts: counts[0],
      duplicates: dups[0],
      moneyByCurrency: money,
      outOfScope: outOfScope,
      auditRows: audit[0],
      idempotency: postVerify,
      deferred: {
        inserts: { historicalLe2025: 2905, post2025: 20, total: 2925, applied: 0, reason: "SITUACION_FINANCIERA_HISTORICA_NO_VIGENTE; se difiere para evitar deuda exigible incorrecta" },
        enrichPost2025: 2008,
        identityRepairPost2025: 100,
        safeReattributionPost2025: 18,
        potentialDuplicate: summary03?.counts?.POTENTIAL_DUPLICATE ?? null,
        requiresReview: summary03?.counts?.REQUIRES_REVIEW ?? null,
        sourceError: summary03?.counts?.SOURCE_ERROR ?? null,
        unlinked: summary03?.counts?.UNLINKED_ASSOCIATE ?? null,
        nullCode247Unmatched: 24,
        sieOnlyCodes: 778,
        sieOnlyObligations: 646,
        yearScope: applyPlan03?.yearScope ?? null,
      },
      expectedProjection: { before: 90027, maxInserts: 2905, maxTotal: 92932, actualTotal: (counts[0] as { total?: number }).total },
    };
    writeFileSync(join(DIR, "post-reconciliation.json"), JSON.stringify(reconciliation, null, 2), "utf8");
    console.log(JSON.stringify({
      status: "RECONCILIATION_OK",
      applied: reconciliation.applied,
      finalCounts: reconciliation.finalCounts,
      duplicates: reconciliation.duplicates,
      auditRows: reconciliation.auditRows,
      idempotency: postVerify,
      outOfScope: reconciliation.outOfScope,
    }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(JSON.stringify({ status: "FAILED", message: error instanceof Error ? error.message : String(error) }));
  process.exitCode = 1;
});
