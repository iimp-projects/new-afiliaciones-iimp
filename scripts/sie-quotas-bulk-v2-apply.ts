import "dotenv/config";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, appendFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { createReadStream } from "node:fs";
import { join } from "node:path";
import { Prisma, PrismaClient } from "@prisma/client";
import { PostgresQuotaSyncLock } from "@/modules/afiliaciones/quotas/Services/PostgresQuotaSyncLock";
import { sha256 } from "@/modules/afiliaciones/quotas/Services/QuotaIdentityResolver";

/**
 * SIE-QUOTAS-BULK-MIGRATION-V2 — FASE 08 APPLY.
 * Aplica el plan PREVIEW sobre LOCAL en lotes transaccionales, con checkpoint,
 * revalidacion por operacion, auditoria y proteccion de datos locales.
 *
 * Uso:
 *   npx tsx scripts/sie-quotas-bulk-v2-apply.ts --mode=dry-run
 *   npx tsx scripts/sie-quotas-bulk-v2-apply.ts --mode=apply --backup-manifest=reports/sie-quotas-bulk-migration-v2/backup-manifest.json
 */

const _argv = process.argv.slice(2);
const _get = (k: string, d: string) => { const h = _argv.find((a) => a.startsWith(`--${k}=`)); return h ? h.slice(k.length + 3) : d; };
const OUT = _get("out", join(process.cwd(), ".tmp", "sie-quotas-bulk-v2"));
const PLAN = join(OUT, "apply-plan.jsonl");
const APPLIED = join(OUT, "applied-operations.jsonl");
const CHECKPOINT = join(OUT, "apply-checkpoint.json");
const EXTRACT_META = join(OUT, "extract-meta.json");

type Opts = { mode: "dry-run" | "apply"; batchSize: number; resume: boolean; limit: number | null; backupManifest: string | null; plan: string };
function parseArgs(argv: string[]): Opts {
  const get = (k: string, d: string) => { const h = argv.find((a) => a.startsWith(`--${k}=`)); return h ? h.slice(k.length + 3) : d; };
  return {
    mode: get("mode", "dry-run") === "apply" ? "apply" : "dry-run",
    batchSize: Math.max(1, Number(get("batch-size", "500")) || 500),
    resume: argv.includes("--resume"),
    limit: get("limit", "") ? Number(get("limit", "")) : null,
    backupManifest: get("backup-manifest", "") || null,
    plan: get("plan", PLAN),
  };
}
const opts = parseArgs(process.argv.slice(2));
const prisma = new PrismaClient();

function db(): { host: string; database: string; url: string } {
  const u = new URL(process.env.DATABASE_URL ?? "");
  return { host: u.hostname, database: u.pathname.replace(/^\//, ""), url: u.toString() };
}
const sha256File = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");
const dateVal = (v: string | null) => (v ? new Date(`${v}T00:00:00.000Z`) : null);
const dec = (v: string | null) => (v == null ? null : new Prisma.Decimal(v));

function gate() {
  const d = db();
  if (!["localhost", "127.0.0.1", "::1"].includes(d.host)) throw new Error(`REFUSE_NON_LOCAL_TARGET host=${d.host}`);
  const authorizedDb = process.env.SIE_QUOTAS_AUTHORIZED_DB ?? null;
  const allowed = d.database === "local_bd_afiliaciones" || (authorizedDb !== null && d.database === authorizedDb);
  if (!allowed) throw new Error(`REFUSE_UNAUTHORIZED_LOCAL_DATABASE db=${d.database}`);
  if (opts.mode === "apply") {
    if (!opts.backupManifest) throw new Error("APPLY requiere --backup-manifest.");
    if (!existsSync(opts.backupManifest)) throw new Error("backup-manifest no existe.");
    const m = JSON.parse(readFileSync(opts.backupManifest, "utf8"));
    if (!existsSync(m.path)) throw new Error("El dump del backup no existe.");
    if (sha256File(m.path) !== m.sha256) throw new Error("sha256 del backup no coincide.");
    if (!/^ok/i.test(String(m.validation))) throw new Error(`Backup no validado: ${m.validation}`);
  }
  if (!existsSync(opts.plan)) throw new Error(`Falta apply-plan: ${opts.plan}`);
}

type Financial = {
  orgCode: string; socCod: string; socPagIte: number; quotaType: string; amount: string; currency: string;
  accountingStatus: string; membershipType: string; originalAmount: string | null; originalCurrency: string | null;
  currencyNormalized: string | null; paidAmount: string | null; balanceAmount: string | null; financialStatus: string;
  paidAt: string | null; periodStart: string | null; periodEnd: string | null; documentTypeCode: string | null;
  documentSerie: string | null; documentNumber: string | null; documentDate: string | null; contractVersion: string;
  legacyKey: string; payloadHash: string; serviceReferences: unknown; quality: unknown;
};
type PlanOp = {
  sourceKey: string; category: string; op: "INSERT" | "ENRICH" | "SAFE_REATTRIBUTION"; personId: number | null;
  localId: number | null; proposedSourceKey: string | null; org: string; socCod: string; socPagIte: number;
  concept: string; year: number; quotaNumber: number | null; currency: string | null; financial: Financial;
};

const qualityJson = (q: any) => (q ?? { source: "SIE_V2" }) as Prisma.InputJsonValue;
const refsJson = (r: unknown) => (Array.isArray(r) ? r : []) as Prisma.InputJsonValue;

function updateData(op: PlanOp, existing: any, now: Date): Prisma.AssociateQuotaUpdateInput {
  const f = op.financial;
  const data: any = {
    contractVersion: "v2",
    orgCode: f.orgCode, socCod: f.socCod, socPagIte: f.socPagIte, quotaType: f.quotaType,
    accountingStatus: f.accountingStatus as any, membershipType: f.membershipType,
    legacyKey: f.legacyKey, sourcePayloadHash: f.payloadHash,
    financialDataQuality: qualityJson(f.quality), serviceReferences: refsJson(f.serviceReferences),
    financialEnrichedAt: now, isPresentInLastSuccessfulSync: true, lastSeenAt: now,
  };
  if (op.op === "SAFE_REATTRIBUTION") data.institutionalCode = existing.institutional_code ?? f.socCod;
  if (f.originalAmount != null) { data.originalAmount = dec(f.originalAmount); data.amount = new Prisma.Decimal(f.amount); }
  if (f.originalCurrency != null) data.originalCurrency = f.originalCurrency;
  if (f.currencyNormalized != null) { data.currencyNormalized = f.currencyNormalized; data.currency = f.currency; }
  if (f.paidAmount != null) data.paidAmount = dec(f.paidAmount);
  if (f.balanceAmount != null) data.balanceAmount = dec(f.balanceAmount);
  // Preserva un estado local conocido si la fuente reporta DESCONOCIDA.
  data.financialStatus = f.financialStatus === "DESCONOCIDA" && existing.financial_status
    ? existing.financial_status
    : (f.financialStatus as any);
  if (f.paidAt) data.paidAt = dateVal(f.paidAt);
  if (f.periodStart) data.periodStart = dateVal(f.periodStart);
  if (f.periodEnd) data.periodEnd = dateVal(f.periodEnd);
  if (f.documentTypeCode != null) data.documentTypeCode = f.documentTypeCode;
  if (f.documentDate) data.documentDate = dateVal(f.documentDate);
  if (f.documentSerie != null) data.receiptSerie = f.documentSerie;
  if (f.documentNumber != null) data.receiptNumber = f.documentNumber;
  return data;
}

function createData(op: PlanOp, personDoc: { dt: string; dn: string } | undefined, now: Date): Prisma.AssociateQuotaUncheckedCreateInput {
  const f = op.financial;
  const dnHash = personDoc ? sha256(personDoc.dn.trim()) : sha256(`unknown|${op.socCod}`);
  return {
    personId: op.personId, institutionalCode: f.socCod, provider: "SIE",
    documentType: (personDoc?.dt ?? "OTHER") as any, documentNumberHash: dnHash,
    sourceKey: op.proposedSourceKey ?? f.legacyKey, sourcePayloadHash: f.payloadHash,
    concept: op.concept as any, quotaNumber: op.quotaNumber, year: op.year,
    currency: f.originalCurrency == null && f.currencyNormalized == null ? "S/" : f.currency,
    amount: new Prisma.Decimal(f.originalAmount != null ? f.amount : "0.00"),
    accountingStatus: f.accountingStatus as any, membershipType: f.membershipType,
    paidAt: dateVal(f.paidAt), periodStart: dateVal(f.periodStart), periodEnd: dateVal(f.periodEnd),
    receiptSerie: f.documentSerie, receiptNumber: f.documentNumber,
    orgCode: f.orgCode, socCod: f.socCod, socPagIte: f.socPagIte, quotaType: f.quotaType,
    originalAmount: dec(f.originalAmount), originalCurrency: f.originalCurrency, currencyNormalized: f.currencyNormalized,
    paidAmount: dec(f.paidAmount), balanceAmount: dec(f.balanceAmount), financialStatus: f.financialStatus as any,
    documentTypeCode: f.documentTypeCode, documentDate: dateVal(f.documentDate),
    legacyKey: f.legacyKey, contractVersion: "v2", serviceReferences: refsJson(f.serviceReferences),
    financialDataQuality: qualityJson(f.quality), financialEnrichedAt: now,
    isPresentInLastSuccessfulSync: true, lastSeenAt: now,
  };
}

type Applied = { insert: number; enrich: number; reattrib: number; reconciled: number; skipped: number; byReason: Record<string, number> };
const emptyApplied = (): Applied => ({ insert: 0, enrich: 0, reattrib: 0, reconciled: 0, skipped: 0, byReason: {} });
const bump = (a: Applied, k: string) => { a.byReason[k] = (a.byReason[k] ?? 0) + 1; };

async function applyBatch(ops: PlanOp[], personDocs: Map<number, { dt: string; dn: string }>, claimedLocal: Set<number>, now: Date, extractionId: string, planHash: string, batchIndex: number): Promise<Applied> {
  const total = emptyApplied();
  await prisma.$transaction(async (tx) => {
    for (const op of ops) {
      try {
        if (op.op === "INSERT") {
          try {
            await tx.associateQuota.create({ data: createData(op, op.personId != null ? personDocs.get(op.personId) : undefined, now) });
            total.insert += 1;
            appendFileSync(APPLIED, JSON.stringify({ op: "INSERT", action: "CREATED", sourceKey: op.sourceKey, id: null }) + "\n", "utf8");
          } catch (e) {
            if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
              const existing = await tx.associateQuota.findUnique({ where: { legacyKey: op.financial.legacyKey } });
              if (existing && existing.year === op.year && existing.concept === op.concept) {
                total.reconciled += 1; bump(total, "INSERT_ALREADY_PRESENT");
                appendFileSync(APPLIED, JSON.stringify({ op: "INSERT", action: "RECONCILED", sourceKey: op.sourceKey, id: existing.id }) + "\n", "utf8");
              } else {
                total.skipped += 1; bump(total, "INSERT_UNIQUE_CONFLICT");
                appendFileSync(APPLIED, JSON.stringify({ op: "INSERT", action: "SKIPPED_UNIQUE_CONFLICT", sourceKey: op.sourceKey }) + "\n", "utf8");
              }
            } else throw e;
          }
          continue;
        }

        const id = op.localId;
        if (id == null) { total.skipped += 1; bump(total, "MISSING_LOCAL_ID"); continue; }
        if (claimedLocal.has(id)) { total.skipped += 1; bump(total, "LOCAL_ROW_ALREADY_CLAIMED"); continue; }
        const existing = await tx.associateQuota.findUnique({ where: { id } });
        if (!existing) { total.skipped += 1; bump(total, "LOCAL_ROW_NOT_FOUND"); continue; }
        if (existing.concept !== op.concept || existing.year !== op.year || (op.concept === "CUOTA" && existing.quotaNumber !== op.quotaNumber)) {
          total.skipped += 1; bump(total, "IDENTITY_DRIFT"); continue;
        }
        if (op.op === "SAFE_REATTRIBUTION" && existing.legacyKey != null && existing.legacyKey !== op.financial.legacyKey) {
          total.skipped += 1; bump(total, "LEGACY_ALREADY_ASSIGNED"); continue;
        }
        if (existing.voucherNumber != null || existing.voucherRequestId != null) {
          total.skipped += 1; bump(total, "PROTECTED_VOUCHER"); continue;
        }
        claimedLocal.add(id);
        const existingView = { institutional_code: existing.institutionalCode, financial_status: existing.financialStatus };
        await tx.associateQuota.update({ where: { id }, data: updateData(op, existingView, now) });
        if (op.op === "SAFE_REATTRIBUTION") total.reattrib += 1; else total.enrich += 1;
        appendFileSync(APPLIED, JSON.stringify({ op: op.op, action: "UPDATED", sourceKey: op.sourceKey, id }) + "\n", "utf8");
      } catch (e) {
        total.skipped += 1; bump(total, `ERROR_${(e as Error).name}`);
      }
    }
    if (total.insert + total.enrich + total.reattrib > 0) {
      await tx.auditLog.create({
        data: {
          action: "SIE_QUOTAS_BULK_V2_APPLIED", entity: "AssociateQuota", entityId: String(batchIndex),
          newValues: { extractionId, planHash, batchIndex, ...total } as Prisma.InputJsonValue,
        },
      });
    }
  }, { timeout: 120_000, maxWait: 20_000 });
  return total;
}

async function main() {
  gate();
  const now = new Date();
  const extractionMeta = existsSync(EXTRACT_META) ? JSON.parse(readFileSync(EXTRACT_META, "utf8")) : {};
  const extractionId = extractionMeta.extractionId ?? "unknown";
  const planHash = sha256File(opts.plan);
  mkdirSync(OUT, { recursive: true });

  let startIndex = 0;
  const applied = emptyApplied();
  if (opts.resume && existsSync(CHECKPOINT)) {
    const cp = JSON.parse(readFileSync(CHECKPOINT, "utf8"));
    if (cp.planHash !== planHash) throw new Error("Checkpoint incompatible: planHash distinto. No se reanuda.");
    startIndex = cp.nextIndex ?? 0;
    Object.assign(applied, cp.applied ?? {});
    console.log(`[resume] desde indice ${startIndex}`);
  } else {
    writeFileSync(APPLIED, "", "utf8");
  }

  // documentos por persona (para INSERT)
  const personRows = await prisma.$queryRawUnsafe<any[]>(`SELECT id, document_type::text AS dt, document_number FROM persons`);
  const personDocs = new Map<number, { dt: string; dn: string }>();
  for (const p of personRows) personDocs.set(Number(p.id), { dt: String(p.dt), dn: String(p.document_number) });

  const lock = new PostgresQuotaSyncLock(process.env.DATABASE_URL ?? "");
  const release = opts.mode === "apply" ? await lock.acquire() : async () => {};
  console.log(`[start] mode=${opts.mode} planHash=${planHash.slice(0, 16)} batchSize=${opts.batchSize} extraction=${extractionId}`);

  let index = 0;
  let batch: PlanOp[] = [];
  let batchIndex = 0;
  let processed = 0;
  const claimedLocal = new Set<number>();

  try {
    const rl = createInterface({ input: createReadStream(opts.plan), crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line.trim()) continue;
      if (index < startIndex) { index += 1; continue; }
      index += 1;
      batch.push(JSON.parse(line) as PlanOp);
      if (batch.length >= opts.batchSize) {
        batchIndex += 1;
        processed += batch.length;
        if (opts.mode === "apply") {
          const r = await applyBatch(batch, personDocs, claimedLocal, now, extractionId, planHash, batchIndex);
          applied.insert += r.insert; applied.enrich += r.enrich; applied.reattrib += r.reattrib; applied.reconciled += r.reconciled; applied.skipped += r.skipped;
          for (const [k, v] of Object.entries(r.byReason)) applied.byReason[k] = (applied.byReason[k] ?? 0) + v;
        } else {
          applied.insert += batch.filter((o) => o.op === "INSERT").length;
          applied.enrich += batch.filter((o) => o.op === "ENRICH").length;
          applied.reattrib += batch.filter((o) => o.op === "SAFE_REATTRIBUTION").length;
        }
        writeFileSync(CHECKPOINT, JSON.stringify({ planHash, nextIndex: index, applied, updatedAt: new Date().toISOString() }, null, 2), "utf8");
        console.log(`[batch ${batchIndex}] processed=${processed} insert=${applied.insert} enrich=${applied.enrich} reattrib=${applied.reattrib} reconciled=${applied.reconciled} skipped=${applied.skipped}`);
        batch = [];
        if (opts.limit && processed >= opts.limit) break;
      }
    }
    if (batch.length > 0 && (!opts.limit || processed < opts.limit)) {
      batchIndex += 1;
      processed += batch.length;
      if (opts.mode === "apply") {
        const r = await applyBatch(batch, personDocs, claimedLocal, now, extractionId, planHash, batchIndex);
        applied.insert += r.insert; applied.enrich += r.enrich; applied.reattrib += r.reattrib; applied.reconciled += r.reconciled; applied.skipped += r.skipped;
        for (const [k, v] of Object.entries(r.byReason)) applied.byReason[k] = (applied.byReason[k] ?? 0) + v;
      } else {
        applied.insert += batch.filter((o) => o.op === "INSERT").length;
        applied.enrich += batch.filter((o) => o.op === "ENRICH").length;
        applied.reattrib += batch.filter((o) => o.op === "SAFE_REATTRIBUTION").length;
      }
    }
    writeFileSync(CHECKPOINT, JSON.stringify({ planHash, nextIndex: index, applied, done: true, updatedAt: new Date().toISOString() }, null, 2), "utf8");
  } finally {
    await release();
  }

  const result = { mode: opts.mode, planHash, extractionId, processed, applied, finishedAt: new Date().toISOString() };
  writeFileSync(join(OUT, opts.mode === "apply" ? "apply-result.json" : "dryrun-result.json"), JSON.stringify(result, null, 2), "utf8");
  console.log(`[done] ${JSON.stringify(result.applied)}`);
}

main().catch((e) => { console.error("[apply] FATAL", (e as Error).message); process.exitCode = 2; }).finally(() => prisma.$disconnect());
