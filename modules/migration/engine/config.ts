/**
 * Configuración del motor de migración + guardas de seguridad.
 *
 * Las diferencias entre ambientes se resuelven por configuración (variables de
 * entorno), nunca por lógica de migración distinta.
 *
 * Guardas:
 *  - SOURCE != TARGET (no escribir nunca en el origen).
 *  - TARGET no puede ser QA/PROD sin un override explícito.
 *  - El source se abre en transacción READ ONLY.
 */

export type MigrationMode = "precheck" | "dry-run" | "execute";

export interface MigrationConfig {
  sourceDatabaseUrl: string;
  targetDatabaseUrl: string;
  s3BaseUrl: string;
  s3Bucket: string;
  s3Prefix: string;
  awsProfile: string;
  awsRegion: string;
  mode: MigrationMode;
  batchSize: number;
  runId: string;
  allowNonLocalTarget: boolean;
  concurrency: number;
}

export class MigrationConfigError extends Error {}

export interface ParsedDb {
  host: string;
  port: number;
  database: string;
}

/** Parsea una URL PostgreSQL en host/port/database sin exponer credenciales. */
export function parseDbUrl(url: string): ParsedDb {
  try {
    const u = new URL(url);
    return {
      host: u.hostname,
      port: u.port ? Number(u.port) : 5432,
      database: (u.pathname || "/").replace(/^\//, "").split("/")[0],
    };
  } catch {
    throw new MigrationConfigError("URL de base de datos inválida.");
  }
}

export function isLocalHost(host: string): boolean {
  const h = host.toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "::1";
}

function sameDatabase(a: ParsedDb, b: ParsedDb): boolean {
  return a.host === b.host && a.port === b.port && a.database === b.database;
}

/** Aborta si source y target apuntan a la misma base. */
export function assertDistinctDatabases(sourceUrl: string, targetUrl: string): void {
  const source = parseDbUrl(sourceUrl);
  const target = parseDbUrl(targetUrl);
  if (sameDatabase(source, target)) {
    throw new MigrationConfigError(
      "SOURCE_DB == TARGET_DB. La migración se niega a escribir en la base origen.",
    );
  }
}

/**
 * Aborta si el target es una base remota y no se pasó el override explícito.
 * Esto protege QA/PROD durante el desarrollo (QA_WRITES=0, PROD_WRITES=0).
 */
export function assertSafeTarget(targetUrl: string, allowNonLocalTarget: boolean): void {
  const target = parseDbUrl(targetUrl);
  if (!isLocalHost(target.host) && !allowNonLocalTarget) {
    throw new MigrationConfigError(
      `El target no es local (host "${target.host}"). Para escribir en un target remoto define MIGRATION_ALLOW_NON_LOCAL_TARGET=true.`,
    );
  }
}

const VALID_MODES: readonly MigrationMode[] = ["precheck", "dry-run", "execute"];

function env(source: Record<string, string | undefined>): Record<string, string | undefined> {
  return source;
}

/** Resuelve la configuración desde variables de entorno y aplica las guardas. */
export function resolveMigrationConfig(processEnv: Record<string, string | undefined> = process.env): MigrationConfig {
  const e = env(processEnv);

  const sourceDatabaseUrl = e.MIGRATION_SOURCE_DATABASE_URL ?? e.LEGACY_DATABASE_URL;
  const targetDatabaseUrl = e.MIGRATION_TARGET_DATABASE_URL ?? e.DATABASE_URL;

  if (!sourceDatabaseUrl) throw new MigrationConfigError("MIGRATION_SOURCE_DATABASE_URL (o LEGACY_DATABASE_URL) es obligatorio.");
  if (!targetDatabaseUrl) throw new MigrationConfigError("MIGRATION_TARGET_DATABASE_URL (o DATABASE_URL) es obligatorio.");

  const mode = (e.MIGRATION_MODE ?? "precheck") as MigrationMode;
  if (!VALID_MODES.includes(mode)) throw new MigrationConfigError(`MIGRATION_MODE debe ser uno de: ${VALID_MODES.join(", ")}.`);

  const batchSizeRaw = Number(e.MIGRATION_BATCH_SIZE ?? "250");
  const batchSize = Number.isInteger(batchSizeRaw) && batchSizeRaw > 0 ? batchSizeRaw : 250;

  const concurrencyRaw = Number(e.MIGRATION_CONCURRENCY ?? "1");
  const concurrency = Number.isInteger(concurrencyRaw) && concurrencyRaw >= 1 ? concurrencyRaw : 1;

  assertDistinctDatabases(sourceDatabaseUrl, targetDatabaseUrl);
  assertSafeTarget(targetDatabaseUrl, e.MIGRATION_ALLOW_NON_LOCAL_TARGET === "true");

  return {
    sourceDatabaseUrl,
    targetDatabaseUrl,
    s3BaseUrl: e.MIGRATION_S3_BASE_URL ?? "",
    s3Bucket: e.MIGRATION_S3_BUCKET ?? "",
    s3Prefix: e.MIGRATION_S3_PREFIX ?? "afiliaciones/legacy/documents/",
    awsProfile: e.MIGRATION_AWS_PROFILE ?? "",
    awsRegion: e.MIGRATION_AWS_REGION ?? e.AWS_DEFAULT_REGION ?? "",
    mode,
    batchSize,
    runId: e.MIGRATION_RUN_ID ?? deterministicRunId(),
    allowNonLocalTarget: e.MIGRATION_ALLOW_NON_LOCAL_TARGET === "true",
    concurrency,
  };
}

/** Run-id determinista (sin Date.now) para trazabilidad reproducible. */
export function deterministicRunId(): string {
  return "local-simulation";
}
