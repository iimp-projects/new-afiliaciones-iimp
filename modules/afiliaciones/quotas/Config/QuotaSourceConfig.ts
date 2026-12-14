/**
 * SIE-QUOTAS-LOCAL-SOURCE-CUTOVER-01
 *
 * Fuente de verdad de cuotas y controles de transicion.
 *
 * Las banderas conservan el comportamiento actual por defecto:
 * - Lectura: SIE (el directorio conserva su fallback historico mientras no se
 *   autorice el corte).
 * - Creacion: SIE (la creacion existente sigue apuntando al contrato SIE).
 * - Actualizaciones financieras: deshabilitadas.
 *
 * Para operar con PostgreSQL como fuente oficial se debe fijar, de forma
 * explicita y por ambiente:
 *   QUOTA_READ_SOURCE=POSTGRES
 *   QUOTA_CREATE_SOURCE=POSTGRES
 *   QUOTA_CREATE_ENABLED=true
 *   QUOTA_SIE_FALLBACK_ENABLED=false
 *
 * Cuando QUOTA_READ_SOURCE=POSTGRES no se permite ninguna consulta silenciosa
 * ni de enriquecimiento hacia la API de cuotas SIE.
 */

export type QuotaSource = "SIE" | "POSTGRES";

export class QuotaSourceConfigurationError extends Error {
  public constructor(message: string, public readonly code: "INVALID" | "SIE_DISABLED" | "WRITE_DISABLED") {
    super(message);
    this.name = "QuotaSourceConfigurationError";
  }
}

function normalizeSource(value: string | undefined, variable: string): QuotaSource | null {
  if (value === undefined || value.trim() === "") return null;
  const normalized = value.trim().toUpperCase();
  if (normalized === "SIE") return "SIE";
  if (normalized === "POSTGRES" || normalized === "POSTGRESQL" || normalized === "DB") return "POSTGRES";
  throw new QuotaSourceConfigurationError(`${variable} debe ser SIE o POSTGRES.`, "INVALID");
}

function parseEnabled(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === "") return fallback;
  const normalized = value.trim().toLowerCase();
  if (normalized === "true" || normalized === "1" || normalized === "yes" || normalized === "on") return true;
  if (normalized === "false" || normalized === "0" || normalized === "no" || normalized === "off") return false;
  return fallback;
}

function isProductionRuntime(env: Record<string, string | undefined>): boolean {
  return (env.NODE_ENV ?? "").trim().toLowerCase() === "production";
}

/**
 * Compuerta obligatoria: en runtime productivo (QA/PROD compilados) la fuente
 * PostgreSQL solo se activa con aprobacion explicita. Sin `QUOTA_CUTOVER_APPROVED=true`
 * se conserva SIE, evitando un corte accidental antes de la conciliacion.
 * En LOCAL (NODE_ENV distinto de production) la compuerta no aplica.
 */
function gateProductionSource(source: QuotaSource, env: Record<string, string | undefined>): QuotaSource {
  if (source !== "POSTGRES") return source;
  if (!isProductionRuntime(env)) return source;
  return parseEnabled(env.QUOTA_CUTOVER_APPROVED, false) ? "POSTGRES" : "SIE";
}

/** Fuente de lectura efectiva. Ante valor invalido se conserva SIE (comportamiento vigente). */
export function getQuotaReadSource(env: Record<string, string | undefined> = process.env): QuotaSource {
  try {
    return gateProductionSource(normalizeSource(env.QUOTA_READ_SOURCE, "QUOTA_READ_SOURCE") ?? "SIE", env);
  } catch {
    return "SIE";
  }
}

export function isPostgresQuotaSource(env: Record<string, string | undefined> = process.env): boolean {
  return getQuotaReadSource(env) === "POSTGRES";
}

/** Fuente de creacion individual de cuotas. Por defecto SIE (sin cambio operativo). */
export function getQuotaCreationSource(env: Record<string, string | undefined> = process.env): QuotaSource {
  try {
    return gateProductionSource(normalizeSource(env.QUOTA_CREATE_SOURCE, "QUOTA_CREATE_SOURCE") ?? "SIE", env);
  } catch {
    return "SIE";
  }
}

export function isLocalQuotaCreationSource(env: Record<string, string | undefined> = process.env): boolean {
  return getQuotaCreationSource(env) === "POSTGRES";
}

/** Habilita mutaciones financieras (backfill/enriquecimiento). Deshabilitado por defecto. */
export function isQuotaFinancialUpdateEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return parseEnabled(env.QUOTA_FINANCIAL_UPDATE_ENABLED, false);
}

/**
 * Permite enriquecer/consultar SIE en fallback cuando la fuente primaria no
 * tiene informacion. Nunca se permite cuando la fuente es PostgreSQL.
 */
export function isSieFallbackEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (isPostgresQuotaSource(env)) return false;
  return parseEnabled(env.QUOTA_SIE_FALLBACK_ENABLED, true);
}

/** Indica si la lectura de cuotas debe ir a SIE (fuente SIE). */
export function shouldQuerySieForQuotaReads(env: Record<string, string | undefined> = process.env): boolean {
  return getQuotaReadSource(env) === "SIE";
}

/**
 * Bloquea las rutas administrativas que consultan o enriquecen desde SIE
 * cuando la fuente oficial es PostgreSQL.
 */
export function assertSieQuotaReadsAllowed(env: Record<string, string | undefined> = process.env): void {
  if (isPostgresQuotaSource(env)) {
    throw new QuotaSourceConfigurationError(
      "La fuente de cuotas es PostgreSQL; las consultas a SIE estan deshabilitadas para evitar divergencias.",
      "SIE_DISABLED",
    );
  }
}

/** Bloquea escrituras financieras provenientes de SIE mientras no se autoricen. */
export function assertQuotaFinancialUpdatesAllowed(env: Record<string, string | undefined> = process.env): void {
  if (!isQuotaFinancialUpdateEnabled(env)) {
    throw new QuotaSourceConfigurationError(
      "Las actualizaciones financieras de cuotas estan deshabilitadas.",
      "WRITE_DISABLED",
    );
  }
}
