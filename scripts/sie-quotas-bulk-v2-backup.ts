import "dotenv/config";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";

/**
 * SIE-QUOTAS-BULK-MIGRATION-V2 — FASE 08: backup recuperable LOCAL.
 * Genera pg_dump (custom), verifica integridad con pg_restore --list y emite manifiesto.
 */

const PG_BIN = process.env.PG_BIN ?? "C:\\Program Files\\PostgreSQL\\17\\bin";
const PG_DUMP = join(PG_BIN, "pg_dump.exe");
const PG_RESTORE = join(PG_BIN, "pg_restore.exe");
const OUT_ROOT = join(process.cwd(), ".tmp", "sie-quotas-bulk-v2");
const OUT_DIR = join(OUT_ROOT, "backup");
const REPORT_DIR = join(process.cwd(), "reports", "sie-quotas-bulk-migration-v2");
const DUMP = join(OUT_DIR, "pre-apply.dump");
const MANIFEST = join(REPORT_DIR, "backup-manifest.json");

const prisma = new PrismaClient();

function parseDb(): { host: string; port: string; user: string; password: string; database: string; url: string } {
  const url = process.env.DATABASE_URL ?? "";
  const u = new URL(url);
  return {
    host: u.hostname, port: u.port || "5432", user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password), database: u.pathname.replace(/^\//, ""), url,
  };
}

function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash("sha256");
    const s = createReadStream(path);
    s.on("data", (d) => h.update(d));
    s.on("end", () => resolve(h.digest("hex")));
    s.on("error", reject);
  });
}

async function economicCounts() {
  const total = await prisma.$queryRawUnsafe<any[]>(`SELECT COUNT(*)::int n FROM associate_quotas`);
  const byCurrency = await prisma.$queryRawUnsafe<any[]>(`SELECT currency, COUNT(*)::int n, SUM(amount)::text amount FROM associate_quotas GROUP BY currency ORDER BY currency`);
  const byConcept = await prisma.$queryRawUnsafe<any[]>(`SELECT concept, COUNT(*)::int n, SUM(amount)::text amount FROM associate_quotas GROUP BY concept ORDER BY concept`);
  const payments = await prisma.$queryRawUnsafe<any[]>(`SELECT COUNT(*)::int n, COALESCE(SUM(total_amount),0)::text total FROM payments`);
  const vouchers = await prisma.$queryRawUnsafe<any[]>(`SELECT COUNT(*)::int n FROM associate_voucher_requests`);
  const coverage = await prisma.$queryRawUnsafe<any[]>(`SELECT COUNT(*)::int n FROM manual_payment_coverage`);
  const withIdentity = await prisma.$queryRawUnsafe<any[]>(`SELECT COUNT(*)::int n FROM associate_quotas WHERE org_code IS NOT NULL AND soc_cod IS NOT NULL AND soc_pag_ite IS NOT NULL`);
  return { total: total[0], byCurrency, byConcept, payments: payments[0], vouchers: vouchers[0], coverage: coverage[0], withIdentity: withIdentity[0] };
}

async function main() {
  const db = parseDb();
  if (!["localhost", "127.0.0.1", "::1"].includes(db.host)) throw new Error(`REFUSE_NON_LOCAL_TARGET host=${db.host}`);
  if (db.database !== "local_bd_afiliaciones") throw new Error(`REFUSE_UNAUTHORIZED_LOCAL_DATABASE db=${db.database}`);
  if (!existsSync(PG_DUMP)) throw new Error(`pg_dump no encontrado en ${PG_DUMP}`);
  mkdirSync(OUT_DIR, { recursive: true });
  mkdirSync(REPORT_DIR, { recursive: true });

  const startedAt = new Date().toISOString();
  console.log(`[backup] LOCAL ${db.host}:${db.port}/${db.database} -> ${DUMP}`);
  const env = { ...process.env, PGPASSWORD: db.password };
  execFileSync(PG_DUMP, ["-h", db.host, "-p", db.port, "-U", db.user, "-d", db.database, "-Fc", "-f", DUMP], { env, stdio: "inherit" });

  const sizeBytes = statSync(DUMP).size;
  if (sizeBytes <= 0) throw new Error("Backup vacio.");
  const sha256 = await sha256File(DUMP);

  // Verificacion de integridad: listar contenido del dump
  let restoreList = "";
  let validation = "FAILED";
  try {
    restoreList = execFileSync(PG_RESTORE, ["--list", DUMP], { env, encoding: "utf8" });
    const entries = restoreList.split(/\r?\n/).filter((l) => l && !l.startsWith(";")).length;
    validation = entries > 0 ? `ok (${entries} entradas)` : "FAILED (sin entradas)";
  } catch (e) {
    validation = `FAILED (${(e as Error).message.slice(0, 120)})`;
  }

  const counts = await economicCounts();
  const manifest = {
    timestamp: startedAt,
    finishedAt: new Date().toISOString(),
    environment: `LOCAL ${db.host}:${db.port}/${db.database}`,
    tool: PG_DUMP,
    format: "custom (-Fc)",
    path: DUMP,
    sizeBytes,
    sha256,
    validation,
    counts,
  };
  writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2), "utf8");
  writeFileSync(join(OUT_DIR, "restore-list.txt"), restoreList, "utf8");
  console.log(`[backup] size=${(sizeBytes / 1024 / 1024).toFixed(1)}MB sha256=${sha256.slice(0, 16)} validation=${validation}`);
  console.log(`[backup] manifest -> ${MANIFEST}`);
  console.log(`[backup] BEFORE total=${counts.total.n} withIdentity=${counts.withIdentity.n} payments=${counts.payments.n} vouchers=${counts.vouchers.n} coverage=${counts.coverage.n}`);
}

main().catch((e) => { console.error("[backup] ERROR", (e as Error).message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
