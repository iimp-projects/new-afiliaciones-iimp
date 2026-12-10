import "dotenv/config";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";

/**
 * SIE-QUOTAS-BULK-UPDATE-ONLY — FASE 08: conciliacion por asociado (solo lectura).
 * Modos:
 *   --mode=snapshot --label=before|after --out=<dir>
 *   --mode=reconcile --out=<dir> [--report=<dir>]
 */
const argv = process.argv.slice(2);
const get = (k: string, d: string) => { const h = argv.find((a) => a.startsWith(`--${k}=`)); return h ? h.slice(k.length + 3) : d; };
const OUT = get("out", join(process.cwd(), ".tmp", "sie-quotas-bulk-v2"));
const REPORT = get("report", join(process.cwd(), "reports", "sie-quotas-bulk-migration-v2"));
const prisma = new PrismaClient();
const readJson = (p: string) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null);

type Agg = { count: number; penPaid: number; penBal: number; usdPaid: number; usdBal: number; unknownPaid: number; unknownBal: number };
const empty = (): Agg => ({ count: 0, penPaid: 0, penBal: 0, usdPaid: 0, usdBal: 0, unknownPaid: 0, unknownBal: 0 });

async function snapshot() {
  const rows = await prisma.$queryRawUnsafe<any[]>(`
    SELECT person_id,
      COUNT(*)::int n,
      COALESCE(SUM(paid_amount) FILTER (WHERE COALESCE(currency_normalized, currency) IN ('PEN','S/')),0)::text pen_paid,
      COALESCE(SUM(balance_amount) FILTER (WHERE COALESCE(currency_normalized, currency) IN ('PEN','S/')),0)::text pen_bal,
      COALESCE(SUM(paid_amount) FILTER (WHERE COALESCE(currency_normalized, currency) IN ('USD','US$')),0)::text usd_paid,
      COALESCE(SUM(balance_amount) FILTER (WHERE COALESCE(currency_normalized, currency) IN ('USD','US$')),0)::text usd_bal,
      COALESCE(SUM(paid_amount) FILTER (WHERE COALESCE(currency_normalized, currency) NOT IN ('PEN','S/','USD','US$')),0)::text unk_paid,
      COALESCE(SUM(balance_amount) FILTER (WHERE COALESCE(currency_normalized, currency) NOT IN ('PEN','S/','USD','US$')),0)::text unk_bal
    FROM associate_quotas
    WHERE concept='CUOTA' AND person_id IS NOT NULL
    GROUP BY person_id`);
  const map: Record<string, Agg> = {};
  for (const r of rows) {
    map[String(r.person_id)] = {
      count: Number(r.n), penPaid: Number(r.pen_paid), penBal: Number(r.pen_bal),
      usdPaid: Number(r.usd_paid), usdBal: Number(r.usd_bal), unknownPaid: Number(r.unk_paid), unknownBal: Number(r.unk_bal),
    };
  }
  return map;
}

async function reconcile() {
  const before = readJson(join(OUT, "per-associate-before.json")) ?? {};
  const after = readJson(join(OUT, "per-associate-after.json")) ?? {};
  const clsFile = join(OUT, "classification.c-before.jsonl");
  const cls = existsSync(clsFile) ? readFileSync(clsFile, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)) : [];

  const codes = await prisma.$queryRawUnsafe<any[]>(`SELECT person_id, external_code, vigente FROM sie_associate_records WHERE person_id IS NOT NULL ORDER BY person_id`);
  const codeMap: Record<string, string[]> = {};
  const multi = new Set<number>();
  for (const c of codes) {
    const p = String(c.person_id);
    (codeMap[p] ??= []).push(String(c.external_code));
  }
  const personRows = await prisma.$queryRawUnsafe<any[]>(`SELECT person_id, COUNT(*)::int n FROM sie_associate_records WHERE person_id IS NOT NULL GROUP BY person_id`);
  for (const p of personRows) if (Number(p.n) > 1) multi.add(Number(p.person_id));

  type Per = { sieC: number; match: number; enrich: number; safe: number; insert: number; orphan: number; reused: number; dup: number; srcErr: number; conflict: number };
  const per: Record<string, Per> = {};
  const bump = (pid: string, k: keyof Per) => { (per[pid] ??= { sieC: 0, match: 0, enrich: 0, safe: 0, insert: 0, orphan: 0, reused: 0, dup: 0, srcErr: 0, conflict: 0 }); per[pid][k] += 1; };
  for (const o of cls) {
    const pid = o.personId == null ? `unlinked` : String(o.personId);
    bump(pid, "sieC");
    if (o.category === "MATCH") bump(pid, "match");
    else if (o.category === "ENRICH") bump(pid, "enrich");
    else if (o.category === "SAFE_REATTRIBUTION") bump(pid, "safe");
    else if (o.category === "INSERT") bump(pid, "insert");
    else if (o.category === "ORPHAN_ASSOCIATE") bump(pid, "orphan");
    else if (o.category === "REUSED_LEGACY_KEY") bump(pid, "reused");
    else if (o.category === "POTENTIAL_DUPLICATE") bump(pid, "dup");
    else if (o.category === "SOURCE_ERROR") bump(pid, "srcErr");
    else if (o.category === "FINANCIAL_CONFLICT") bump(pid, "conflict");
  }

  const allPersons = new Set<string>([...Object.keys(per), ...Object.keys(before), ...Object.keys(after), ...Object.keys(codeMap)]);
  const csv: string[] = ["personId,relatedInstitutionalCodes,sieC,beforeCount,afterCount,updated,added,unchanged,exceptions,penPaid,penPending,usdPaid,usdPending"];
  const summary = {
    persons: 0, personsWithSieC: 0, singleCodePersons: 0, multiCodePersons: 0,
    sieC: 0, updated: 0, added: 0, unchanged: 0, exceptions: 0, beforeTotal: 0, afterTotal: 0,
    penPaid: 0, penPending: 0, usdPaid: 0, usdPending: 0,
    personsWithCountMismatch: 0,
  };
  for (const pid of [...allPersons].sort((a, b) => (a === "unlinked" ? 1 : b === "unlinked" ? -1 : Number(a) - Number(b)))) {
    const c = per[pid];
    const b = before[pid] ?? empty();
    const a = after[pid] ?? empty();
    const sieC = c?.sieC ?? 0;
    const updated = (c?.enrich ?? 0) + (c?.safe ?? 0);
    const added = Math.max(0, a.count - b.count);
    const exceptions = (c?.orphan ?? 0) + (c?.reused ?? 0) + (c?.dup ?? 0) + (c?.srcErr ?? 0) + (c?.conflict ?? 0);
    const unchanged = c?.match ?? 0;
    const related = pid === "unlinked" ? "" : (codeMap[pid] ?? []).join("|");
    csv.push([pid, related, sieC, b.count, a.count, updated, added, unchanged, exceptions,
      b.penPaid.toFixed(4), b.penBal.toFixed(4), b.usdPaid.toFixed(4), b.usdBal.toFixed(4)].join(","));
    summary.persons += 1;
    if (sieC > 0) summary.personsWithSieC += 1;
    if (pid !== "unlinked") { if (multi.has(Number(pid))) summary.multiCodePersons += 1; else summary.singleCodePersons += 1; }
    summary.sieC += sieC; summary.updated += updated; summary.added += added; summary.unchanged += unchanged; summary.exceptions += exceptions;
    summary.beforeTotal += b.count; summary.afterTotal += a.count;
    summary.penPaid += a.penPaid; summary.penPending += a.penBal; summary.usdPaid += a.usdPaid; summary.usdPending += a.usdBal;
    if (sieC > 0 && a.count < sieC - exceptions) summary.personsWithCountMismatch += 1;
  }
  mkdirSync(OUT, { recursive: true });
  mkdirSync(REPORT, { recursive: true });
  writeFileSync(join(OUT, "per-associate-reconciliation.csv"), csv.join("\n"), "utf8");
  writeFileSync(join(REPORT, "per-associate-reconciliation.json"), JSON.stringify({ generatedAt: new Date().toISOString(), summary, note: "Totales monetarios = estado AFTER por moneda. CSV completo (sensible) en .tmp." }, null, 2), "utf8");
  console.log(JSON.stringify(summary, null, 2));
}

(async () => {
  const mode = get("mode", "reconcile");
  if (mode === "snapshot") {
    const label = get("label", "after");
    const snap = await snapshot();
    writeFileSync(join(OUT, `per-associate-${label}.json`), JSON.stringify(snap), "utf8");
    console.log(`[snapshot ${label}] persons=${Object.keys(snap).length} totalCuotas=${Object.values(snap).reduce((s, v) => s + v.count, 0)}`);
  } else {
    await reconcile();
  }
})().catch((e) => { console.error("PER-ASSOCIATE ERROR", (e as Error).message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
