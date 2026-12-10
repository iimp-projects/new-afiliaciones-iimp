import "dotenv/config";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";

/**
 * SIE-QUOTAS-BULK-MIGRATION-V2 — FASE 07/09 VERIFY + idempotencia.
 * Read-only sobre LOCAL. Emite evidencias sanitizadas a reports/.
 */
const OUT = join(process.cwd(), ".tmp", "sie-quotas-bulk-v2");
const REPORT = join(process.cwd(), "reports", "sie-quotas-bulk-migration-v2");
const prisma = new PrismaClient();

const readJson = (p: string) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null);

async function q<T = any>(sql: string): Promise<T[]> { return prisma.$queryRawUnsafe<T[]>(sql); }

async function main() {
  mkdirSync(REPORT, { recursive: true });
  const meta = readJson(join(OUT, "extract-meta.json"));
  const first = readJson(join(OUT, "preview-summary.first.json"));
  const after = readJson(join(OUT, "preview-summary.json"));
  const applyFirst = readJson(join(OUT, "apply-result.first.json"));
  const applySecond = readJson(join(OUT, "apply-result.json"));
  const backup = readJson(join(process.cwd(), "reports", "sie-quotas-bulk-migration-v2", "backup-manifest.json"));

  // Source keys for LOCAL_ONLY
  const sourceKeys = new Set(readFileSync(join(OUT, "source-keys.txt"), "utf8").split(/\r?\n/).filter(Boolean));

  const counts = (await q(`SELECT COUNT(*)::int total,
    COUNT(org_code)::int with_org, COUNT(legacy_key)::int with_legacy, COUNT(contract_version)::int contract_any,
    SUM(CASE WHEN contract_version='v2' THEN 1 ELSE 0 END)::int contract_v2,
    SUM(CASE WHEN person_id IS NULL THEN 1 ELSE 0 END)::int person_null,
    COUNT(DISTINCT legacy_key)::int distinct_legacy,
    COUNT(DISTINCT (org_code||'|'||soc_cod||'|'||soc_pag_ite))::int distinct_identity
    FROM associate_quotas`))[0];
  const byCurrency = await q(`SELECT currency, COUNT(*)::int n, SUM(amount)::text amount,
    SUM(original_amount)::text original, SUM(paid_amount)::text paid, SUM(balance_amount)::text balance
    FROM associate_quotas GROUP BY currency ORDER BY currency`);
  const byConcept = await q(`SELECT concept, COUNT(*)::int n, SUM(amount)::text amount FROM associate_quotas GROUP BY concept ORDER BY concept`);
  const byFin = await q(`SELECT COALESCE(financial_status::text,'(null)') s, COUNT(*)::int n FROM associate_quotas GROUP BY financial_status ORDER BY n DESC`);
  const byAcct = await q(`SELECT accounting_status::text s, COUNT(*)::int n FROM associate_quotas GROUP BY accounting_status ORDER BY n DESC`);
  const byType = await q(`SELECT COALESCE(quota_type,'(null)') t, COUNT(*)::int n FROM associate_quotas GROUP BY quota_type ORDER BY n DESC`);
  const byTypeCurrency = await q(`SELECT COALESCE(quota_type,'(null)') t, currency, COUNT(*)::int n, SUM(original_amount)::text original FROM associate_quotas WHERE original_amount IS NOT NULL GROUP BY quota_type, currency ORDER BY t, currency`);
  const payments = (await q(`SELECT COUNT(*)::int n, COALESCE(SUM(total_amount),0)::text total FROM payments`))[0];
  const vouchers = (await q(`SELECT COUNT(*)::int n FROM associate_voucher_requests`))[0];
  const coverage = (await q(`SELECT COUNT(*)::int n FROM manual_payment_coverage`))[0];
  const persons = (await q(`SELECT COUNT(*)::int n FROM persons`))[0];
  const sieRecords = (await q(`SELECT COUNT(*)::int n FROM sie_associate_records`))[0];
  const multiCode = (await q(`SELECT COUNT(*)::int n FROM (SELECT person_id FROM sie_associate_records WHERE person_id IS NOT NULL GROUP BY person_id HAVING COUNT(*)>1) t`))[0];

  // LOCAL_ONLY: filas con identidad cuyo legacy no está en la extracción
  const localIdent = await q(`SELECT org_code, soc_cod, soc_pag_ite, amount::text amount, currency FROM associate_quotas WHERE org_code IS NOT NULL AND soc_cod IS NOT NULL AND soc_pag_ite IS NOT NULL`);
  let localOnly = 0; let localOnlyPen = 0; let localOnlyUsd = 0;
  for (const r of localIdent) {
    const k = `SIE|${String(r.org_code).trim()}|${String(r.soc_cod).trim()}|${Number(r.soc_pag_ite)}`;
    if (!sourceKeys.has(k)) { localOnly += 1; if (r.currency === "US$") localOnlyUsd += Number(r.amount ?? 0); else localOnlyPen += Number(r.amount ?? 0); }
  }
  const noIdentity = (await q(`SELECT COUNT(*)::int n FROM associate_quotas WHERE org_code IS NULL OR soc_cod IS NULL OR soc_pag_ite IS NULL`))[0];

  // Personas vinculadas desde la fuente (socCod con persona)
  const resolvedCodes = new Set<string>();
  for (const line of readFileSync(join(OUT, "classification.jsonl"), "utf8").split(/\r?\n/)) {
    if (!line.trim()) continue; const o = JSON.parse(line); if (o.personId != null) resolvedCodes.add(o.socCod);
  }

  const inserted = applyFirst?.applied?.insert ?? 0;
  const enriched = applyFirst?.applied?.enrich ?? 0;
  const reattributed = applyFirst?.applied?.reattrib ?? 0;

  const report = {
    generatedAt: new Date().toISOString(),
    extraction: meta,
    idempotency: {
      secondApply: applySecond?.applied ?? null,
      secondPlanCategories: after?.categories ?? null,
      expectedZeroWrites: (applySecond?.applied?.insert ?? -1) === 0 && (applySecond?.applied?.enrich ?? -1) === 0 && (applySecond?.applied?.reattrib ?? -1) === 0,
    },
    firstApply: applyFirst?.applied ?? null,
    before: backup?.counts ?? null,
    after: { counts, byCurrency, byConcept, byFin, byAcct, byType, byTypeCurrency, payments, vouchers, coverage, persons, sieRecords, multiCode },
    localOnly: { rows: localOnly, penAmount: localOnlyPen, usdAmount: localOnlyUsd, noIdentityRows: noIdentity.n },
    applied: { inserted, enriched, reattributed },
    personsLinkedFromSource: resolvedCodes.size,
  };
  writeFileSync(join(REPORT, "verify.json"), JSON.stringify(report, null, 2), "utf8");

  console.log("=== VERIFY AFTER ===");
  console.log("counts", JSON.stringify(counts));
  console.log("byCurrency", JSON.stringify(byCurrency));
  console.log("byConcept", JSON.stringify(byConcept));
  console.log("byFin", JSON.stringify(byFin));
  console.log("byAcct", JSON.stringify(byAcct));
  console.log("byType", JSON.stringify(byType));
  console.log("byTypeCurrency", JSON.stringify(byTypeCurrency));
  console.log("payments", JSON.stringify(payments), "vouchers", JSON.stringify(vouchers), "coverage", JSON.stringify(coverage));
  console.log("persons", JSON.stringify(persons), "sieRecords", JSON.stringify(sieRecords), "multiCode", JSON.stringify(multiCode));
  console.log("localOnly", JSON.stringify(report.localOnly));
  console.log("idempotency secondApply", JSON.stringify(report.idempotency));
  console.log("personsLinkedFromSource", resolvedCodes.size);
}

main().catch((e) => { console.error("VERIFY ERROR", (e as Error).message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
