/**
 * SIE-QUOTAS-LOCAL-SOURCE-CUTOVER-01/02 - Smoke/validacion LOCAL de cuotas.
 *
 * Demuestra, sin contactar la API de cuotas SIE, que:
 *  - la conexion corresponde a PostgreSQL LOCAL (guard de seguridad);
 *  - la lectura de cuotas proviene de PostgreSQL (QuotaSourceService);
 *  - la creacion individual persiste en associate_quotas (provider AFILIACIONES);
 *  - la auditoria QUOTA_LOCAL_CREATE se registra;
 *  - repetir la misma clave de idempotencia no duplica;
 *  - una clave distinta sobre la misma obligacion se rechaza (DUPLICATE_QUOTA);
 *  - dos creaciones concurrentes no duplican (restriccion unica);
 *  - el saldo pendiente se actualiza de inmediato.
 *
 * Uso (LOCAL unicamente):
 *   npx tsx scripts/sie-quotas-local-create-smoke.ts --person=2
 *   npx tsx scripts/sie-quotas-local-create-smoke.ts --person=2 --actor=1 --apply
 *   npx tsx scripts/sie-quotas-local-create-smoke.ts --cleanup
 *
 * Guardas: no se ejecuta con NODE_ENV=production y, con --apply, exige que la
 * base actual sea LOCAL (nombre con "local" y host loopback). La limpieza solo
 * borra filas/auditorias creadas por este smoke (clave "local-smoke-").
 */

import "dotenv/config";
import { config } from "dotenv";
import { prisma } from "@/lib/prisma";
import { LocalQuotaCreationService, LocalQuotaCreationError } from "@/modules/afiliaciones/quotas/Services/LocalQuotaCreationService";
import { QuotaSourceService } from "@/modules/afiliaciones/quotas/Services/QuotaSourceService";
import { currentQuotaYear } from "@/modules/afiliaciones/quotas/Services/quotaPendingScope";

config({ path: ".env.local", override: true });

const SMOKE_PREFIX = "local-smoke-";

type Args = {
  personId: number | null;
  actorId: number | null;
  year: number;
  quotaNumber: number;
  amount: number;
  currency: "S/" | "US$";
  apply: boolean;
  cleanup: boolean;
};

function parseArgs(argv: string[]): Args {
  const get = (name: string) => {
    const prefix = `--${name}=`;
    return argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length) ?? null;
  };
  const personId = Number(get("person"));
  const actorId = Number(get("actor"));
  return {
    personId: Number.isInteger(personId) && personId > 0 ? personId : null,
    actorId: Number.isInteger(actorId) && actorId > 0 ? actorId : null,
    year: Number(get("year")) > 0 ? Number(get("year")) : new Date().getUTCFullYear(),
    quotaNumber: Number(get("quota")) > 0 ? Number(get("quota")) : 1,
    amount: Number(get("amount")) > 0 ? Number(get("amount")) : 150,
    currency: get("currency") === "US$" ? "US$" : "S/",
    apply: argv.includes("--apply"),
    cleanup: argv.includes("--cleanup"),
  };
}

async function assertLocalDatabase(): Promise<{ db: string; host: string | null; port: number }> {
  const rows = await prisma.$queryRaw<Array<{ db: string; host: string | null; port: number }>>`
    SELECT current_database() AS db, inet_server_addr()::text AS host, inet_server_port() AS port`;
  const target = rows[0];
  const normalizedHost = (target.host ?? "").split("/")[0].trim();
  const loopback = !normalizedHost || ["::1", "0:0:0:0:0:0:0:1", "127.0.0.1", "localhost"].includes(normalizedHost);
  if (!/local/i.test(target.db) || !loopback) {
    throw new Error(`Se rechaza la escritura: la base no parece LOCAL (db=${target.db}, host=${target.host}, port=${target.port}).`);
  }
  return target;
}

async function cleanupSmokeData(): Promise<{ quotas: number; audit: number }> {
  const like = `${SMOKE_PREFIX}%`;
  const quotas = await prisma.$executeRaw`
    DELETE FROM associate_quotas
    WHERE provider = 'AFILIACIONES' AND service_references->>'idempotencyKey' LIKE ${like}`;
  const audit = await prisma.$executeRaw`
    DELETE FROM sys_audit_logs
    WHERE action = 'QUOTA_LOCAL_CREATE' AND new_values->>'idempotencyKey' LIKE ${like}`;
  return { quotas, audit };
}

type PersistedRow = {
  id: number;
  provider: string;
  institutional_code: string | null;
  concept: string;
  year: number;
  quota_number: number | null;
  currency: string;
  amount: string;
  accounting_status: string;
  source_key: string;
};

async function findPersisted(idempotencyKey: string): Promise<PersistedRow | null> {
  const rows = await prisma.$queryRaw<PersistedRow[]>`
    SELECT id, provider, institutional_code, concept, year, quota_number, currency,
           amount::text AS amount, accounting_status, source_key
    FROM associate_quotas
    WHERE provider = 'AFILIACIONES' AND service_references->>'idempotencyKey' = ${idempotencyKey}`;
  return rows[0] ?? null;
}

async function countAudit(idempotencyKey: string): Promise<number> {
  const rows = await prisma.$queryRaw<Array<{ n: number }>>`
    SELECT count(*)::int AS n FROM sys_audit_logs
    WHERE action = 'QUOTA_LOCAL_CREATE' AND new_values->>'idempotencyKey' = ${idempotencyKey}`;
  return rows[0]?.n ?? 0;
}

async function main() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Este smoke es solo para LOCAL; NODE_ENV=production no esta permitido.");
  }
  const args = parseArgs(process.argv.slice(2));

  if (args.cleanup) {
    const target = await assertLocalDatabase();
    const deleted = await cleanupSmokeData();
    console.log(JSON.stringify({ mode: "CLEANUP", target, deleted }, null, 2));
    return;
  }

  if (!args.personId) throw new Error("Falta --person=<personId>.");
  if (args.apply && !args.actorId) throw new Error("Con --apply se requiere --actor=<userId> valido para la auditoria.");
  const personId = args.personId;

  const target = args.apply ? await assertLocalDatabase() : null;

  console.log(JSON.stringify({
    mode: args.apply ? "APPLY_LOCAL" : "READ_ONLY",
    nodeEnv: process.env.NODE_ENV ?? "(unset)",
    localTarget: target,
    sieCalls: 0,
    note: "Este script no importa ni instancia la API de cuotas SIE.",
  }, null, 2));

  const source = new QuotaSourceService();
  const currentYear = currentQuotaYear();
  console.log(JSON.stringify({
    readSource: source.readSource,
    shouldFallbackToSie: source.shouldFallbackToSie(),
    hasLocalQuotas: await source.hasLocalQuotas(args.personId),
    pendingBefore: await source.pendingTotals(args.personId, currentYear),
  }, null, 2));

  const service = new LocalQuotaCreationService();
  console.log(JSON.stringify({ preview: await service.preview(args.personId) }, null, 2));

  if (!args.apply) {
    console.log("Sin --apply: no se escribio ninguna cuota.");
    return;
  }

  const stamp = Date.now();
  const actor = args.actorId as number;
  const key = `${SMOKE_PREFIX}${stamp}-o1`;
  const input = { idempotencyKey: key, concept: "CUOTA" as const, year: args.year, amount: args.amount, currency: args.currency, quotaNumber: args.quotaNumber };

  const first = await service.create(personId, { id: actor }, input, `smoke-${key}`);
  const replay = await service.create(personId, { id: actor }, input, `smoke-${key}-replay`);
  const duplicate = await captureOutcome(() => service.create(personId, { id: actor }, { ...input, idempotencyKey: `${key}-other` }, `smoke-${key}-other`));

  const persisted = await findPersisted(key);
  const auditCount = await countAudit(key);

  // Concurrencia: dos creaciones simultaneas sobre una segunda obligacion.
  const secondQuotaNumber = args.quotaNumber + 1;
  const concurrentInput = { concept: "CUOTA" as const, year: args.year, amount: args.amount, currency: args.currency, quotaNumber: secondQuotaNumber };
  const concurrent = await Promise.allSettled([
    service.create(personId, { id: actor }, { ...concurrentInput, idempotencyKey: `${SMOKE_PREFIX}${stamp}-o2a` }, `smoke-${stamp}-o2a`),
    service.create(personId, { id: actor }, { ...concurrentInput, idempotencyKey: `${SMOKE_PREFIX}${stamp}-o2b` }, `smoke-${stamp}-o2b`),
  ]);
  const concurrentSuccess = concurrent.filter((entry) => entry.status === "fulfilled").length;
  const concurrentDuplicates = concurrent.filter(
    (entry) => entry.status === "rejected" && entry.reason instanceof LocalQuotaCreationError && entry.reason.code === "DUPLICATE_QUOTA",
  ).length;

  console.log(JSON.stringify({
    created: {
      persisted: persisted ?? null,
      providerIsAfiliaciones: persisted?.provider === "AFILIACIONES",
      auditCount,
      firstIdempotent: first.idempotent,
      idempotentReplay: replay.idempotent,
    },
    duplicateProtection: duplicate === "DUPLICATE_QUOTA",
    concurrency: {
      attempts: 2,
      success: concurrentSuccess,
      duplicates: concurrentDuplicates,
      noDoubleInsert: concurrentSuccess === 1 && concurrentDuplicates === 1,
    },
    pendingAfter: await source.pendingTotals(personId, currentYear),
    sieCalls: 0,
  }, null, 2));
}

async function captureOutcome(action: () => Promise<unknown>): Promise<string | null> {
  try {
    await action();
    return "SUCCESS";
  } catch (error) {
    if (error instanceof LocalQuotaCreationError) return error.code;
    return error instanceof Error ? error.name : "UNKNOWN";
  }
}

main()
  .catch((error) => {
    console.error("[sie-quotas-local-create-smoke] Fallo:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
