/**
 * Punto de entrada de la migración.
 *
 * Uso (desde la raíz del repo):
 *   npx tsx modules/migration/run.ts precheck
 *   npx tsx modules/migration/run.ts dry-run
 *   npx tsx modules/migration/run.ts execute
 *
 * El modo puede venir del argumento o de MIGRATION_MODE. Nunca ejecuta contra
 * un target remoto (QA/PROD) sin MIGRATION_ALLOW_NON_LOCAL_TARGET=true.
 */

import { resolveMigrationConfig } from "./engine/config";
import { runMigration } from "./engine/runner";
import { PrismaTargetWriter } from "./engine/writer";
import { resolveWriterCatalogs } from "./engine/target";
import { PrismaClient } from "@prisma/client";

async function main(): Promise<void> {
  const arg = process.argv[2];
  if (arg && ["precheck", "dry-run", "execute"].includes(arg)) {
    process.env.MIGRATION_MODE = arg;
  }

  const config = resolveMigrationConfig();
  console.log(`[MIGRATION] mode=${config.mode} runId=${config.runId}`);

  let writer;
  if (config.mode === "execute") {
    const prisma = new PrismaClient({ datasources: { db: { url: config.targetDatabaseUrl } } });
    const catalogs = await resolveWriterCatalogs(prisma);
    writer = new PrismaTargetWriter(prisma, catalogs);
  }

  const report = await runMigration(config, writer);
  console.log(JSON.stringify(report, null, 2));
}

main().catch((error) => {
  console.error(`[MIGRATION] abortado: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
