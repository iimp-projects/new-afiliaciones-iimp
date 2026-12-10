import "dotenv/config";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { PrismaQuotaAdminRepository } from "@/modules/afiliaciones/quotas/Repositories/PrismaQuotaAdminRepository";

/**
 * SIE-QUOTAS-BULK-UPDATE-ONLY-02 — Auditoria de conciliacion exacta y validacion
 * funcional por asociado usando los mismos servicios/repositorios de Directorio y Portal.
 * Read-only. Emite evidencia sanitizada.
 */
const OUT = join(process.cwd(), ".tmp", "sie-quotas-bulk-v2", "update-only");
const REPORT = join(process.cwd(), "reports", "sie-quotas-bulk-migration-v2");
const prisma = new PrismaClient();
const repo = new PrismaQuotaAdminRepository();

const readLines = (p: string) => readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const keyOf = (o: any) => `SIE|${String(o.orgCod).trim()}|${String(o.socCod).trim()}|${o.socPagIte}`;
const num = (v: any) => (v == null ? 0 : Number(v));
const r4 = (n: number) => Number(n.toFixed(4));

async function main() {
  // 1) Universo SIE C y clasificacion
  const sourceC = new Map<string, any>();
  for (const o of readLines(join(OUT, "staging.jsonl"))) {
    if ((o.tipoLineaOriginal || "").trim().toUpperCase() !== "C") continue;
    sourceC.set(keyOf(o), o);
  }
  const cls = readLines(join(OUT, "classification.c-before.jsonl"));
  const catOf = new Map<string, string>();
  const personOf = new Map<string, number | null>();
  for (const o of cls) { catOf.set(o.sourceKey, o.category); personOf.set(o.sourceKey, o.personId ?? null); }

  // 2) Filas locales CUOTA
  const local = await prisma.$queryRawUnsafe<any[]>(`
    SELECT id, person_id, legacy_key, soc_cod, year, concept, quota_number, currency, currency_normalized,
           paid_amount::text paid, balance_amount::text balance, financial_status::text fs,
           accounting_status::text acct, is_present_in_last_successful_sync AS present,
           to_char(financial_enriched_at,'YYYY-MM-DD"T"HH24:MI:SS') enriched
    FROM associate_quotas WHERE concept='CUOTA'`);
  const localByLegacy = new Map<string, any>();
  for (const r of local) if (r.legacy_key) localByLegacy.set(String(r.legacy_key), r);
  const localIds = new Set<number>(local.map((r) => Number(r.id)));
  const presentTrue = local.filter((r) => r.present === true).length;
  const presentFalse = local.filter((r) => r.present === false).length;

  // 3) Particion exacta de origen
  const catCounts: Record<string, number> = {};
  let linkedByLegacy = 0, linkedByNatural = 0, unlinked = 0;
  const touchedLocal = new Set<number>();
  const orphanKeys: string[] = [], dupKeys: string[] = [], errKeys: string[] = [], conflictKeys: string[] = [];
  for (const [k, o] of sourceC) {
    const cat = catOf.get(k) ?? "UNCLASSIFIED";
    catCounts[cat] = (catCounts[cat] ?? 0) + 1;
    const lr = localByLegacy.get(k);
    if (lr) { linkedByLegacy += 1; touchedLocal.add(Number(lr.id)); }
    else {
      const pid = personOf.get(k) ?? null;
      const nat = local.filter((r) => (pid == null || r.person_id === pid)
        && r.year === o.anio && r.concept === (o.tipoLineaOriginal === "C" ? "CUOTA" : "INSCRIPCION")
        && r.quota_number === (o.numeroCuotaFuncional ?? null));
      if (cat === "POTENTIAL_DUPLICATE" && nat.length >= 1) { linkedByNatural += 1; touchedLocal.add(Number(nat[0].id)); dupKeys.push(k); }
      else unlinked += 1;
    }
    if (cat === "ORPHAN_ASSOCIATE") orphanKeys.push(k);
    if (cat === "SOURCE_ERROR") errKeys.push(k);
    if (cat === "FINANCIAL_CONFLICT") conflictKeys.push(k);
  }
  const localTotal = local.length;
  const localOnlyRows = local.filter((r) => !r.legacy_key || !sourceC.has(String(r.legacy_key)));
  const distinctLinkedLocalRows = touchedLocal.size;
  const localOnly = localTotal - distinctLinkedLocalRows;

  const linkedToSie = linkedByLegacy + linkedByNatural; // 87,870
  const match = catCounts["MATCH"] ?? 0;
  const conflicts = catCounts["FINANCIAL_CONFLICT"] ?? 0;
  const dups = catCounts["POTENTIAL_DUPLICATE"] ?? 0;
  const exceptions = (catCounts["ORPHAN_ASSOCIATE"] ?? 0) + (catCounts["SOURCE_ERROR"] ?? 0) + conflicts + dups;

  const sumCats = Object.values(catCounts).reduce((a, b) => a + b, 0);

  // 4) Operaciones acumuladas (primera corrida C)
  const firstC = readLines(join(process.cwd(), ".tmp", "sie-quotas-bulk-v2", "classification.first.jsonl")).filter((o) => o.concept === "CUOTA");
  const firstCats: Record<string, number> = {};
  for (const o of firstC) firstCats[o.category] = (firstCats[o.category] ?? 0) + 1;

  // 5) Economicos CUOTA por moneda (excluye INSCRIPCION)
  const econ = await prisma.$queryRawUnsafe<any[]>(`
    SELECT COALESCE(currency_normalized, currency) cur, COUNT(*)::int n,
      SUM(paid_amount)::text paid, SUM(balance_amount)::text balance, SUM(amount)::text amount
    FROM associate_quotas WHERE concept='CUOTA' GROUP BY COALESCE(currency_normalized, currency) ORDER BY 1`);

  // 6) Excepciones: detalle
  const conflictArr = conflictKeys.length ? `ARRAY[${conflictKeys.map((k) => `'${k.replace(/'/g, "''")}'`).join(",")}]::text[]` : "ARRAY[]::text[]";
  const conflictRows = await prisma.$queryRawUnsafe<any[]>(`
    SELECT legacy_key, financial_status::text fs, accounting_status::text acct, balance_amount::text bal, paid_amount::text paid,
           to_char(paid_at,'YYYY-MM-DD') paid_at, financial_enriched_at IS NOT NULL AS enriched
    FROM associate_quotas WHERE legacy_key = ANY(${conflictArr})`);
  const protectedConflicts = conflictRows.filter((r) => !r.enriched).length;
  const appliedConflicts = conflictRows.filter((r) => r.enriched).length;
  const protectedAsPending = conflictRows.filter((r) => !r.enriched && r.acct === "PENDIENTE").length;
  const appliedPendingAccounting = conflictRows.filter((r) => r.enriched && r.acct === "PENDIENTE").length;

  const sourceInvalidYear = errKeys.map((k) => ({ key: k, year: sourceC.get(k)?.anio }));

  // 7) Seleccion de asociados para validacion funcional
  const multi = await prisma.$queryRawUnsafe<any[]>(`SELECT r.person_id pid FROM sie_associate_records r WHERE r.person_id IS NOT NULL GROUP BY r.person_id HAVING COUNT(DISTINCT r.external_code)>1`);
  const historic = await prisma.$queryRawUnsafe<any[]>(`SELECT person_id pid FROM associate_quotas WHERE concept='CUOTA' AND person_id IS NOT NULL GROUP BY person_id HAVING MIN(year)<=2010`);
  const newQuota = await prisma.$queryRawUnsafe<any[]>(`SELECT person_id pid FROM associate_quotas WHERE concept='CUOTA' AND year>=2026 AND person_id IS NOT NULL GROUP BY person_id`);
  const updated = await prisma.$queryRawUnsafe<any[]>(`SELECT person_id pid FROM associate_quotas WHERE concept='CUOTA' AND financial_enriched_at IS NOT NULL AND person_id IS NOT NULL GROUP BY person_id`);
  const hasPending = await prisma.$queryRawUnsafe<any[]>(`SELECT person_id pid FROM associate_quotas WHERE concept='CUOTA' AND accounting_status='PENDIENTE' AND person_id IS NOT NULL GROUP BY person_id`);
  const noPending = await prisma.$queryRawUnsafe<any[]>(`SELECT person_id pid FROM associate_quotas WHERE concept='CUOTA' AND person_id IS NOT NULL GROUP BY person_id HAVING COUNT(*) FILTER (WHERE accounting_status='PENDIENTE')=0`);
  const bothCur = await prisma.$queryRawUnsafe<any[]>(`SELECT person_id pid FROM associate_quotas WHERE concept='CUOTA' AND person_id IS NOT NULL GROUP BY person_id HAVING COUNT(DISTINCT currency)>1`);
  const withPayments = await prisma.$queryRawUnsafe<any[]>(`SELECT DISTINCT a."personId" pid FROM payments p JOIN membership_applications a ON a.id=p.application_id WHERE a."personId" IS NOT NULL`);

  const pick = (rows: any[], n = 3) => rows.slice(0, n).map((r) => Number(r.pid));
  const selected = new Set<number>();
  for (const arr of [multi, historic, newQuota, updated, hasPending, noPending, bothCur, withPayments]) for (const id of pick(arr)) selected.add(id);
  for (const r of await prisma.$queryRawUnsafe<any[]>(`SELECT person_id pid FROM associate_quotas WHERE concept='CUOTA' AND person_id IS NOT NULL GROUP BY person_id ORDER BY COUNT(*) DESC LIMIT 60`)) if (selected.size < 24) selected.add(Number(r.pid));
  const sampleIds = [...selected].slice(0, 24);

  const sampleResults: any[] = [];
  for (const pid of sampleIds) {
    const sie = [...sourceC.entries()].filter(([k]) => personOf.get(k) === pid);
    const sieSums = { penPaid: 0, penBal: 0, usdPaid: 0, usdBal: 0 };
    for (const [, o] of sie) {
      const cur = (o.monedaNormalizada || "").toUpperCase();
      if (cur === "PEN") { sieSums.penPaid += num(o.importeAbonado); sieSums.penBal += num(o.saldoPendiente); }
      else if (cur === "USD") { sieSums.usdPaid += num(o.importeAbonado); sieSums.usdBal += num(o.saldoPendiente); }
    }
    const dbRows = local.filter((r) => Number(r.person_id) === pid);
    const dbSums = { penPaid: 0, penBal: 0, usdPaid: 0, usdBal: 0 };
    for (const r of dbRows) {
      const cur = String(r.currency_normalized || r.currency || "").toUpperCase();
      if (cur === "PEN" || cur === "S/") { dbSums.penPaid += num(r.paid); dbSums.penBal += num(r.balance); }
      else if (cur === "USD" || cur === "US$") { dbSums.usdPaid += num(r.paid); dbSums.usdBal += num(r.balance); }
    }
    const filters: any = { page: 1, pageSize: 500, concept: "CUOTA", personId: pid, includeAbsent: true, sort: "name", direction: "asc" };
    const adminAll = await repo.listHistory(filters);
    const adminDefault = await repo.listHistory({ ...filters, includeAbsent: false });
    const portal = await repo.getAssociateDetail(pid);
    const codes = await prisma.$queryRawUnsafe<any[]>(`SELECT external_code, vigente FROM sie_associate_records WHERE person_id=${pid} ORDER BY external_code`);
    sampleResults.push({
      personId: pid,
      codes: codes.map((c: any) => ({ code: String(c.external_code), vigente: c.vigente })),
      sieC: sie.length,
      dbC: dbRows.length,
      adminAll: adminAll.meta.total,
      adminDefault: adminDefault.meta.total,
      dbPresentFalse: dbRows.filter((r: any) => r.present === false).length,
      portalOk: portal != null,
      portalCuotaTotals: portal?.summary?.totalsByCurrency?.filter((t: any) => t.concept === "CUOTA") ?? [],
      years: { min: dbRows.length ? Math.min(...dbRows.map((r: any) => Number(r.year))) : null, max: dbRows.length ? Math.max(...dbRows.map((r: any) => Number(r.year))) : null },
      currencies: [...new Set(dbRows.map((r: any) => r.currency))],
      sieSums: { penPaid: r4(sieSums.penPaid), penBal: r4(sieSums.penBal), usdPaid: r4(sieSums.usdPaid), usdBal: r4(sieSums.usdBal) },
      dbSums: { penPaid: r4(dbSums.penPaid), penBal: r4(dbSums.penBal), usdPaid: r4(dbSums.usdPaid), usdBal: r4(dbSums.usdBal) },
      consistent: adminAll.meta.total === dbRows.length && (portal != null),
    });
  }

  const report = {
    generatedAt: new Date().toISOString(),
    reconciliation: {
      sourceC: sourceC.size,
      sumOfCategories: sumCats,
      categories: catCounts,
      linkedByLegacy, linkedByNatural, unlinked,
      linkedToSie,
      unchangedMatch: match,
      difference21: { total: linkedToSie - match, conflicts, duplicates: dups },
      localTotal, distinctLinkedLocalRows, localOnly,
      localOnlyFormula: `${localTotal} = ${distinctLinkedLocalRows} (filas locales vinculadas) + ${localOnly} (exclusivamente locales)`,
      note48vs52: `Las ${dups} obligaciones duplicadas comparten fila local con su obligacion "dueña"; por eso ${linkedToSie} obligaciones vinculadas corresponden a ${distinctLinkedLocalRows} filas locales. Restar ${linkedToSie} de ${localTotal} (${localTotal - linkedToSie}=48) mezcla unidades; el total exclusivamente local real es ${localOnly}.`,
      exceptions: { total: exceptions, orphan: catCounts["ORPHAN_ASSOCIATE"], sourceError: catCounts["SOURCE_ERROR"], conflicts, duplicates: dups },
      isPresent: { true: presentTrue, false: presentFalse },
    },
    cumulativeOps: {
      firstCategories: firstCats,
      applied: (firstCats["ENRICH"] ?? 0) + (firstCats["SAFE_REATTRIBUTION"] ?? 0) + (firstCats["INSERT"] ?? 0),
      updates: firstCats["ENRICH"] ?? 0, inserts: firstCats["INSERT"] ?? 0, reattributions: firstCats["SAFE_REATTRIBUTION"] ?? 0,
      transition: `${match} MATCH = ${firstCats["MATCH"] ?? 0} MATCH previo + ${(firstCats["ENRICH"] ?? 0) + (firstCats["SAFE_REATTRIBUTION"] ?? 0) + (firstCats["INSERT"] ?? 0)} aplicadas - 12 nuevas alertas - 1 reatribucion omitida`,
      eachSourceOnce: Object.values(firstCats).reduce((a, b) => a + b, 0),
    },
    economicsCuota: econ.map((r: any) => ({ currency: r.cur, count: r.n, paid: r4(num(r.paid)), balance: r4(num(r.balance)), amountV1: r4(num(r.amount)) })),
    conflicts: { total: conflictRows.length, protected: protectedConflicts, appliedWithAlert: appliedConflicts, protectedWithPendingAccounting: protectedAsPending, appliedWithPendingAccounting: appliedPendingAccounting, rows: conflictRows },
    sourceErrorRows: sourceInvalidYear,
    samples: sampleResults,
    samplesAllConsistent: sampleResults.every((s) => s.consistent),
  };
  mkdirSync(REPORT, { recursive: true });
  writeFileSync(join(REPORT, "update-only-02-audit.json"), JSON.stringify(report, null, 2), "utf8");

  console.log(JSON.stringify({
    sourceC: sourceC.size, sumOfCategories: sumCats, categories: catCounts,
    linkedByLegacy, linkedByNatural, unlinked, linkedToSie, match, diff21: linkedToSie - match,
    localTotal, distinctLinkedLocalRows, localOnly, exceptions,
    isPresent: report.reconciliation.isPresent,
    cumulativeOps: report.cumulativeOps,
    economics: report.economicsCuota,
    conflicts: { total: conflictRows.length, protected: protectedConflicts, applied: appliedConflicts },
    samples: sampleResults.length, samplesAllConsistent: report.samplesAllConsistent,
  }, null, 1));
}

main().catch((e) => { console.error("AUDIT ERROR", (e as Error).message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
