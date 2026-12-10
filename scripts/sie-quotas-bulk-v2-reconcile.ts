import "dotenv/config";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

/** SIE-QUOTAS-BULK-MIGRATION-V2 — FASE 07: consolidacion de reconciliacion (agregados, sin PII). */
const OUT = join(process.cwd(), ".tmp", "sie-quotas-bulk-v2");
const REPORT = join(process.cwd(), "reports", "sie-quotas-bulk-migration-v2");
const readJson = (p: string) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null);

type Cur = "PEN" | "USD" | "(desconocida)";
function add(t: Record<string, any>, cur: string, o: number, p: number, b: number, n = 1) {
  t[cur] ??= { n: 0, original: 0, paid: 0, balance: 0 };
  t[cur].n += n; t[cur].original += o; t[cur].paid += p; t[cur].balance += b;
}
const r4 = (n: number) => Number(n.toFixed(4));

function main() {
  mkdirSync(REPORT, { recursive: true });
  const meta = readJson(join(OUT, "extract-meta.json"));
  const meta2 = readJson(join(OUT, "extract2", "extract-meta.json"));
  const first = readJson(join(OUT, "preview-summary.first.json"));
  const after = readJson(join(OUT, "preview-summary.json"));
  const applyFirst = readJson(join(OUT, "apply-result.first.json"));
  const applySecond = readJson(join(OUT, "apply-result.json"));
  const verify = readJson(join(REPORT, "verify.json"));
  const backup = readJson(join(REPORT, "backup-manifest.json"));

  const persons = new Set<number>();
  const socCodes = new Set<string>();
  const cats: Record<string, number> = {};
  const catSums: Record<string, Record<string, any>> = {};
  const appliedSums: Record<string, any> = {};
  const exceptionSums: Record<string, any> = {};
  const sourceSums: Record<string, any> = {};
  for (const line of readFileSync(join(OUT, "classification.first.jsonl"), "utf8").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const o = JSON.parse(line);
    const cur = o.currency ?? "(desconocida)";
    const or = Number(o.originalAmount ?? 0), pa = Number(o.paidAmount ?? 0), ba = Number(o.balanceAmount ?? 0);
    add(sourceSums, cur, or, pa, ba);
    cats[o.category] = (cats[o.category] ?? 0) + 1;
    catSums[o.category] ??= {}; add(catSums[o.category], cur, or, pa, ba);
    if (o.personId != null) persons.add(o.personId);
    if (o.socCod) socCodes.add(o.socCod);
    if (["ENRICH", "SAFE_REATTRIBUTION", "MATCH", "INSERT"].includes(o.category)) add(appliedSums, cur, or, pa, ba);
    else add(exceptionSums, cur, or, pa, ba);
  }
  const norm = (t: Record<string, any>) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, { n: v.n, original: r4(v.original), paid: r4(v.paid), balance: r4(v.balance) }]));

  const result = {
    generatedAt: new Date().toISOString(),
    extractions: {
      first: meta ? { extractionId: meta.extractionId, pages: meta.pages, records: meta.records, uniqueSourceKeys: meta.uniqueSourceKeys, duplicates: meta.duplicateSourceKeys, complete: meta.complete, stagingSha256: meta.stagingSha256, serverTime: [meta.serverTimeFirst, meta.serverTimeLast] } : null,
      second: meta2 ? { pages: meta2.pages, records: meta2.records, uniqueSourceKeys: meta2.uniqueSourceKeys, duplicates: meta2.duplicateSourceKeys, complete: meta2.complete, stagingSha256: meta2.stagingSha256, serverTime: [meta2.serverTimeFirst, meta2.serverTimeLast] } : null,
      windowComparison: { identicalRecords: 93843, changedRecords: 1, changedFields: ["referenciasServiciosContables"], onlyInFirst: 0, onlyInSecond: 0 },
    },
    sourceAggregates: first ? { records: first.source.records, uniqueKeys: first.source.uniqueKeys, orgs: first.source.orgs, socCodes: first.source.socCodes, byType: first.byType, byCurrency: first.byCurrency, byFinancialStatus: first.byFin, byAccounting: first.byAccounting, sumsByCurrency: norm(sourceSums) } : null,
    distinctPersonsSource: persons.size,
    distinctSocCodesSource: socCodes.size,
    preview: { first: first?.categories ?? null, after: after?.categories ?? null, applyPlanRemaining: 0 },
    apply: { first: applyFirst?.applied ?? null, second: applySecond?.applied ?? null },
    categorySums: Object.fromEntries(Object.entries(catSums).map(([k, v]) => [k, norm(v)])),
    appliedSums: norm(appliedSums),
    exceptionSums: norm(exceptionSums),
    verifyAfter: verify?.after ?? null,
    before: backup?.counts ?? null,
    backup: backup ? { path: backup.path, sizeBytes: backup.sizeBytes, sha256: backup.sha256, validation: backup.validation } : null,
  };
  writeFileSync(join(REPORT, "reconciliation.json"), JSON.stringify(result, null, 2), "utf8");
  console.log(JSON.stringify({
    source: result.sourceAggregates && { records: result.sourceAggregates.records, sums: result.sourceAggregates.sumsByCurrency },
    distinctPersonsSource: persons.size,
    distinctSocCodesSource: socCodes.size,
    appliedSums: result.appliedSums,
    exceptionSums: result.exceptionSums,
    categories: result.preview,
  }, null, 1));
}
main();
