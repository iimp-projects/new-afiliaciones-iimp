export class SiePersonLookupConfigurationError extends Error {
  public constructor(
    message: string,
    public readonly code: "DISABLED" | "INVALID",
  ) {
    super(message);
    this.name = "SiePersonLookupConfigurationError";
  }
}

export type SiePersonLookupConfig = {
  enabled: true;
  baseUrl: string;
  user: string;
  password: string;
  connectTimeoutMs: number;
  readTimeoutMs: number;
  totalTimeoutMs: number;
};

const DEFAULT_CONNECT_TIMEOUT_MS = 5_000;
const DEFAULT_READ_TIMEOUT_MS = 10_000;
const DEFAULT_TOTAL_TIMEOUT_MS = 15_000;

/**
 * Configuracion independiente de la integracion de incorporacion/renovacion.
 * Nunca usa ASSOCIATES_API_BASE_URL como fallback: el endpoint A02.1 puede
 * vivir en otra instancia (por ejemplo, el contenedor local del puerto 8081).
 *
 * Las credenciales pueden reutilizarse de la cuenta tecnica existente, pero el
 * token se obtiene contra SIE_PERSON_LOOKUP_BASE_URL (cache por host).
 */
export function getSiePersonLookupConfig(env: Record<string, string | undefined> = process.env): SiePersonLookupConfig {
  const enabled = parseEnabled(env.SIE_PERSON_LOOKUP_ENABLED);
  if (!enabled) {
    throw new SiePersonLookupConfigurationError(
      "La consulta institucional de personas está deshabilitada.",
      "DISABLED",
    );
  }

  const baseUrlRaw = (env.SIE_PERSON_LOOKUP_BASE_URL ?? "").trim();
  if (!baseUrlRaw) {
    throw new SiePersonLookupConfigurationError(
      "Falta SIE_PERSON_LOOKUP_BASE_URL para la consulta institucional de personas.",
      "INVALID",
    );
  }

  let url: URL;
  try {
    url = new URL(baseUrlRaw);
  } catch {
    throw new SiePersonLookupConfigurationError(
      "SIE_PERSON_LOOKUP_BASE_URL no es una URL válida.",
      "INVALID",
    );
  }

  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) {
    throw new SiePersonLookupConfigurationError(
      "SIE_PERSON_LOOKUP_BASE_URL debe ser una URL HTTP(S) válida.",
      "INVALID",
    );
  }
  if (url.username || url.password) {
    throw new SiePersonLookupConfigurationError(
      "SIE_PERSON_LOOKUP_BASE_URL no debe incluir credenciales.",
      "INVALID",
    );
  }

  const user = (env.SIE_PERSON_LOOKUP_USER ?? env.ASSOCIATES_API_USER ?? "").trim();
  const password = env.SIE_PERSON_LOOKUP_PASSWORD ?? env.ASSOCIATES_API_PASSWORD;
  if (!user || !password) {
    throw new SiePersonLookupConfigurationError(
      "Faltan las credenciales técnicas para la consulta institucional de personas.",
      "INVALID",
    );
  }

  const connectTimeoutMs = parseTimeout(
    env.SIE_PERSON_LOOKUP_CONNECT_TIMEOUT_MS,
    DEFAULT_CONNECT_TIMEOUT_MS,
    "SIE_PERSON_LOOKUP_CONNECT_TIMEOUT_MS",
    500,
    30_000,
  );
  const readTimeoutMs = parseTimeout(
    env.SIE_PERSON_LOOKUP_READ_TIMEOUT_MS,
    DEFAULT_READ_TIMEOUT_MS,
    "SIE_PERSON_LOOKUP_READ_TIMEOUT_MS",
    1_000,
    60_000,
  );
  const totalTimeoutMs = parseTimeout(
    env.SIE_PERSON_LOOKUP_TOTAL_TIMEOUT_MS,
    DEFAULT_TOTAL_TIMEOUT_MS,
    "SIE_PERSON_LOOKUP_TOTAL_TIMEOUT_MS",
    1_000,
    60_000,
  );
  if (totalTimeoutMs < readTimeoutMs) {
    throw new SiePersonLookupConfigurationError(
      "SIE_PERSON_LOOKUP_TOTAL_TIMEOUT_MS no puede ser menor que SIE_PERSON_LOOKUP_READ_TIMEOUT_MS.",
      "INVALID",
    );
  }

  return {
    enabled: true,
    baseUrl: url.toString().replace(/\/$/, ""),
    user,
    password,
    connectTimeoutMs,
    readTimeoutMs,
    totalTimeoutMs,
  };
}

/** true solo si el flag está activo y la configuración privada es válida. */
export function isSiePersonLookupAvailable(env: Record<string, string | undefined> = process.env): boolean {
  try {
    getSiePersonLookupConfig(env);
    return true;
  } catch {
    return false;
  }
}

function parseEnabled(value: string | undefined): boolean {
  if (value === undefined || value.trim() === "") return false;
  const normalized = value.trim().toLowerCase();
  if (normalized === "true" || normalized === "1") return true;
  if (normalized === "false" || normalized === "0") return false;
  throw new SiePersonLookupConfigurationError(
    "SIE_PERSON_LOOKUP_ENABLED debe ser true o false.",
    "INVALID",
  );
}

function parseTimeout(
  value: string | undefined,
  fallback: number,
  name: string,
  min: number,
  max: number,
): number {
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new SiePersonLookupConfigurationError(
      `${name} debe ser un entero entre ${min} y ${max}.`,
      "INVALID",
    );
  }
  return parsed;
}
