import dotenv from "dotenv";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";

dotenv.config();
dotenv.config({ path: ".env.local", override: true });

const DIR = join(process.cwd(), "reports", "sie-quotas-full-migration-03");
const IDENTITY_DIR = join(process.cwd(), "reports", "sie-quotas-identity-repair-01");

type Category =
  | "MATCH" | "INSERT_REQUIRED" | "ENRICH_REQUIRED" | "UPDATE_REQUIRED" | "IDENTITY_REPAIR_REQUIRED"
  | "SAFE_REATTRIBUTION" | "POTENTIAL_DUPLICATE" | "FINANCIAL_CONFLICT" | "UNLINKED_ASSOCIATE"
  | "AMBIGUOUS_IDENTITY" | "SOURCE_ERROR" | "REQUIRES_REVIEW";

type ManifestItem = {
  category: Category;
  reason: string;
  code: string;
  personId: number | null;
  year: number | null;
  concept: string | null;
  currency: string | null;
  existingId: number | null;
  differences: string[];
  originalAmount: string | null;
  paidAmount: string | null;
  balanceAmount: string | null;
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
  identityRepair: number;
  safeReattribution: number;
  potentialDuplicate: number;
  financialConflict: number;
  requiresReview: number;
  sourceError: number;
  errorCode: string | null;
};

function readJson<T>(file: string): T | null {
  const path = join(DIR, file);
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) as T : null;
}
function writeJson(file: string, value: unknown): void {
  writeFileSync(join(DIR, file), JSON.stringify(value, null, 2), "utf8");
}
function bumpNested(map: Record<string, Record<string, number>>, outer: string, inner: string): void {
  const bucket = map[outer] ?? (map[outer] = {});
  bucket[inner] = (bucket[inner] ?? 0) + 1;
}

async function main(): Promise<void> {
  mkdirSync(DIR, { recursive: true });
  const prisma = new PrismaClient();
  try {
    const coverage = readJson<CoverageRow[]>("coverage-by-code.json") ?? [];
    const summary = readJson<Record<string, unknown>>("manifest-summary.json") ?? {};
    const financial = readJson<Record<string, unknown>>("financial-reconciliation.json") ?? {};
    const directed247 = readJson<Array<{ id: number; category?: string; code?: string; legacyKey?: string | null }>>("directed-247-verified.json") ?? [];
    const coverageByCode = new Map(coverage.map((row) => [row.code, row]));

    // 586 multi-código sin cuota local y 76 adicionales.
    const multi = await prisma.$queryRawUnsafe<Array<{ code: string; person_id: number }>>(`
      WITH mc AS (
        SELECT person_id FROM sie_associate_records
        WHERE person_id IS NOT NULL GROUP BY person_id HAVING count(*) > 1
      ),
      codes AS (
        SELECT s.person_id, trim(s.external_code) AS code
        FROM sie_associate_records s JOIN mc ON mc.person_id = s.person_id
      ),
      local AS (
        SELECT DISTINCT person_id, coalesce(soc_cod, institutional_code) AS code
        FROM associate_quotas WHERE coalesce(soc_cod, institutional_code) IS NOT NULL
      )
      SELECT c.code, c.person_id FROM codes c
      WHERE NOT EXISTS (SELECT 1 FROM local l WHERE l.person_id = c.person_id AND l.code = c.code)
      ORDER BY c.code`);
    const allWithoutQuota = await prisma.$queryRawUnsafe<Array<{ code: string; person_id: number }>>(`
      WITH local AS (
        SELECT DISTINCT person_id, coalesce(soc_cod, institutional_code) AS code
        FROM associate_quotas WHERE coalesce(soc_cod, institutional_code) IS NOT NULL
      )
      SELECT DISTINCT trim(s.external_code) AS code, s.person_id
      FROM sie_associate_records s
      WHERE s.person_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM local l WHERE l.person_id = s.person_id AND l.code = trim(s.external_code))
      ORDER BY code`);
    const multiSet = new Set(multi.map((row) => row.code));
    const additional = allWithoutQuota.filter((row) => !multiSet.has(row.code));

    const directedStatus = (code: string): string => coverageByCode.get(code)?.status ?? "NOT_PROCESSED";
    const buildDirected = (rows: Array<{ code: string; person_id: number }>) => {
      const items = rows.map((row) => ({ code: row.code, personId: row.person_id, status: directedStatus(row.code), found: coverageByCode.get(row.code)?.found ?? 0 }));
      const byStatus: Record<string, number> = {};
      for (const item of items) byStatus[item.status] = (byStatus[item.status] ?? 0) + 1;
      return { total: items.length, byStatus, items };
    };

    // Distribuciones desde el manifiesto.
    const manifestLines = existsSync(join(DIR, "preview-manifest.jsonl"))
      ? readFileSync(join(DIR, "preview-manifest.jsonl"), "utf8").split(/\r?\n/).filter(Boolean)
      : [];
    const byCategoryYear: Record<string, Record<string, number>> = {};
    const byCategoryConcept: Record<string, Record<string, number>> = {};
    const byCategoryCurrency: Record<string, Record<string, number>> = {};
    const byCategoryReason: Record<string, Record<string, number>> = {};
    const codesByCategory: Record<string, Set<string>> = {};
    const sourceErrors: Array<{ code: string; reason: string }> = [];
    let parsed = 0;
    for (const line of manifestLines) {
      let item: ManifestItem;
      try { item = JSON.parse(line) as ManifestItem; } catch { continue; }
      parsed += 1;
      bumpNested(byCategoryYear, item.category, String(item.year ?? "null"));
      bumpNested(byCategoryConcept, item.category, item.concept ?? "null");
      bumpNested(byCategoryCurrency, item.category, item.currency ?? "null");
      bumpNested(byCategoryReason, item.category, item.reason);
      (codesByCategory[item.category] ??= new Set<string>()).add(item.code);
      if (item.category === "SOURCE_ERROR") sourceErrors.push({ code: item.code, reason: item.reason });
    }

    const prior = existsSync(join(IDENTITY_DIR, "manifest-summary.json")) ? JSON.parse(readFileSync(join(IDENTITY_DIR, "manifest-summary.json"), "utf8")) as Record<string, unknown> : null;

    const requiresReviewYears = byCategoryYear.REQUIRES_REVIEW ?? {};
    const postBackup = Object.entries(requiresReviewYears).filter(([year]) => Number(year) >= 2026).reduce((acc, [, n]) => acc + n, 0);
    const matched247 = directed247.filter((row) => row.category === "SAFE_REATTRIBUTION").length;
    const unmatched247 = directed247.filter((row) => row.category !== "SAFE_REATTRIBUTION").length;

    const coverageSummary = {
      generatedAt: new Date().toISOString(),
      universe: summary.universe ?? null,
      byCodeStatus: summary.byCodeStatus ?? null,
      totalCodes: coverage.length,
      codesWithQuotas: coverage.filter((row) => row.status === "HAS_QUOTAS").length,
      codesWithoutQuotas: coverage.filter((row) => row.status === "NO_QUOTAS").length,
      codesWithErrors: coverage.filter((row) => row.status === "ERROR").length,
      codesSkipped: coverage.filter((row) => row.status === "SKIPPED").length,
      obligationsRecovered: coverage.reduce((acc, row) => acc + row.found, 0),
      directed: { multiCodeWithoutQuota586: buildDirected(multi), additionalLinkedWithoutQuota76: buildDirected(additional) },
      nullCode247: { total: directed247.length, matched: matched247, unmatched: unmatched247 },
    };

    const reconciliation = {
      generatedAt: new Date().toISOString(),
      note: "El manifiesto PREVIEW es por obligación y supersede los conteos de planes previos; no se suman ambos.",
      newManifestCounts: summary.counts ?? null,
      parsedManifestItems: parsed,
      byCategoryYear,
      byCategoryConcept,
      byCategoryCurrency,
      byCategoryReason,
      distinctCodesByCategory: Object.fromEntries(Object.entries(codesByCategory).map(([k, v]) => [k, v.size])),
      requiresReviewSnapshot: { total: requiresReviewYears ? Object.values(requiresReviewYears).reduce((a, b) => a + b, 0) : 0, year2026OrLater: postBackup, years: requiresReviewYears },
      sourceErrors: sourceErrors.slice(0, 200),
      priorManifest: prior ? { byRisk: prior.byRisk, byAction: prior.byAction } : null,
      priorVsNew: {
        relabel: { priorSafeRelabel: 1242, priorPendingAfterPilot: 1227, newIdentityRepairRequired: (summary.counts as Record<string, number> | undefined)?.IDENTITY_REPAIR_REQUIRED ?? null },
        import: { priorSafeHistoricalImport: 2804, priorPendingAfterPilot: 2772, newInsertRequired: (summary.counts as Record<string, number> | undefined)?.INSERT_REQUIRED ?? null },
        nullCode247: { prior: 247, newMatchedSafe: matched247, newUnmatchedReview: unmatched247 },
        enrollmentCollision: { priorPotential: 579, newPotentialDuplicate: (summary.counts as Record<string, number> | undefined)?.POTENTIAL_DUPLICATE ?? null },
        snapshot: { priorUnverified: 157, newRequiresReview: (summary.counts as Record<string, number> | undefined)?.REQUIRES_REVIEW ?? null, explanation: "El origen SIE es el respaldo 2026-05-25; el espejo local incluye cuotas posteriores (2026-2027)." },
        identityConflict: { prior: 4, newAmbiguous: (summary.counts as Record<string, number> | undefined)?.AMBIGUOUS_IDENTITY ?? null, newUnlinked: (summary.counts as Record<string, number> | undefined)?.UNLINKED_ASSOCIATE ?? null },
      },
    };

    const localByYear = await prisma.$queryRawUnsafe<Array<{ year: number; n: number }>>(`SELECT year, count(*)::int AS n FROM associate_quotas GROUP BY year ORDER BY year`);
    const localByCurrency = await prisma.$queryRawUnsafe<Array<{ currency: string; n: number; sum: string }>>(`SELECT currency, count(*)::int AS n, coalesce(sum(amount),0)::numeric(16,2)::text AS sum FROM associate_quotas GROUP BY currency ORDER BY currency`);
    const localByConcept = await prisma.$queryRawUnsafe<Array<{ concept: string; n: number }>>(`SELECT concept::text AS concept, count(*)::int AS n FROM associate_quotas GROUP BY concept ORDER BY concept`);
    const localByAccounting = await prisma.$queryRawUnsafe<Array<{ accounting_status: string; n: number }>>(`SELECT accounting_status::text AS accounting_status, count(*)::int AS n FROM associate_quotas GROUP BY accounting_status ORDER BY accounting_status`);
    const localByFinancial = await prisma.$queryRawUnsafe<Array<{ financial_status: string | null; n: number }>>(`SELECT financial_status::text AS financial_status, count(*)::int AS n FROM associate_quotas GROUP BY financial_status ORDER BY financial_status NULLS FIRST`);
    const financialWithLocal = {
      ...financial,
      local: {
        ...(financial.local as Record<string, unknown> | undefined),
        distributions: {
          byYear: Object.fromEntries(localByYear.map((row) => [String(row.year), row.n])),
          byCurrency: Object.fromEntries(localByCurrency.map((row) => [row.currency, { count: row.n, amount: row.sum }])),
          byConcept: Object.fromEntries(localByConcept.map((row) => [row.concept, row.n])),
          byAccountingStatus: Object.fromEntries(localByAccounting.map((row) => [row.accounting_status, row.n])),
          byFinancialStatus: Object.fromEntries(localByFinancial.map((row) => [row.financial_status ?? "NULL", row.n])),
        },
      },
    };

    const counts = (summary.counts ?? {}) as Record<string, number>;
    const sumYears = (category: string, predicate: (year: number) => boolean): number =>
      Object.entries(reconciliation.byCategoryYear[category] ?? {}).reduce((acc, [year, n]) => (predicate(Number(year)) ? acc + n : acc), 0);
    const scopeCategories = ["ENRICH_REQUIRED", "INSERT_REQUIRED", "IDENTITY_REPAIR_REQUIRED", "SAFE_REATTRIBUTION", "POTENTIAL_DUPLICATE", "REQUIRES_REVIEW"];
    const yearScope = {
      upTo2025: Object.fromEntries(scopeCategories.map((category) => [category, sumYears(category, (year) => year <= 2025)])),
      post2025: Object.fromEntries(scopeCategories.map((category) => [category, sumYears(category, (year) => year > 2025)])),
      note: "El origen SIE es el respaldo 2026-05-25. El subconjunto <=2025 es apto para APPLY; el de 2026-2027 debe esperar una fuente actualizada.",
    };
    const applyPlan = {
      generatedAt: new Date().toISOString(),
      mode: "PREVIEW_ONLY",
      note: "No ejecutado. El manifiesto es por obligación; no sumar con planes previos (1.227/2.772/579/157/4).",
      categories: counts,
      distinctCodesByCategory: reconciliation.distinctCodesByCategory,
      phases: {
        phase1_identityRepair: { operations: (counts.IDENTITY_REPAIR_REQUIRED ?? 0) + (counts.SAFE_REATTRIBUTION ?? 0), identityRepair: counts.IDENTITY_REPAIR_REQUIRED ?? 0, safeReattribution: counts.SAFE_REATTRIBUTION ?? 0 },
        phase2_historicalImport: { operations: counts.INSERT_REQUIRED ?? 0 },
        phase3_financialEnrichment: { operations: counts.ENRICH_REQUIRED ?? 0 },
        phase4_review: { operations: (counts.POTENTIAL_DUPLICATE ?? 0) + (counts.REQUIRES_REVIEW ?? 0) + (counts.SOURCE_ERROR ?? 0) + (counts.UNLINKED_ASSOCIATE ?? 0) + (counts.AMBIGUOUS_IDENTITY ?? 0), potentialDuplicate: counts.POTENTIAL_DUPLICATE ?? 0, requiresReview: counts.REQUIRES_REVIEW ?? 0, sourceError: counts.SOURCE_ERROR ?? 0, unlinked: counts.UNLINKED_ASSOCIATE ?? 0 },
        alreadyMatched: { operations: counts.MATCH ?? 0 },
      },
      yearScope,
      safeguards: [
        "APPLY no ejecutado.",
        "Idempotencia por legacy_key única y lock FOR UPDATE.",
        "Preservación de montos/pagos locales cuando SIE devuelve NULL.",
        "Protección de cuotas nativas por proveedor.",
        "Checkpoint por lote en archivo local; reanudación verificada.",
        "No se elimina ninguna fila histórica.",
      ],
    };

    writeJson("coverage-summary.json", coverageSummary);
    writeJson("directed-586.json", buildDirected(multi));
    writeJson("directed-76.json", buildDirected(additional));
    writeJson("manifest-reconciliation.json", reconciliation);
    writeJson("financial-summary.json", financialWithLocal);
    writeJson("source-errors.json", sourceErrors);
    writeJson("apply-plan.json", applyPlan);

    console.log(JSON.stringify({
      status: "ANALYSIS_OK",
      coverage: { withQuotas: coverageSummary.codesWithQuotas, withoutQuotas: coverageSummary.codesWithoutQuotas, errors: coverageSummary.codesWithErrors, skipped: coverageSummary.codesSkipped, obligations: coverageSummary.obligationsRecovered },
      directed586: coverageSummary.directed.multiCodeWithoutQuota586.byStatus,
      directed76: coverageSummary.directed.additionalLinkedWithoutQuota76.byStatus,
      nullCode247: coverageSummary.nullCode247,
      requiresReview: reconciliation.requiresReviewSnapshot,
    }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(JSON.stringify({ status: "FAILED", message: error instanceof Error ? error.message : String(error) }));
  process.exitCode = 1;
});
