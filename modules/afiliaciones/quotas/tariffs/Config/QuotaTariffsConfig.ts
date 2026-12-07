export class QuotaTariffsConfigurationError extends Error {
  public constructor(message: string, public readonly code: "DISABLED" | "WRITE_DISABLED" | "INVALID") {
    super(message);
    this.name = "QuotaTariffsConfigurationError";
  }
}

function parseEnabled(value: string | undefined, label: string): boolean {
  if (value === undefined || value.trim() === "") return false;
  const normalized = value.trim().toLowerCase();
  if (normalized === "true" || normalized === "1") return true;
  if (normalized === "false" || normalized === "0") return false;
  throw new QuotaTariffsConfigurationError(`${label} debe ser true o false.`, "INVALID");
}

export function isQuotaTariffsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  try {
    return parseEnabled(env.QUOTA_TARIFFS_ENABLED, "QUOTA_TARIFFS_ENABLED");
  } catch {
    return false;
  }
}

export function isQuotaTariffsWriteEnabled(env: Record<string, string | undefined> = process.env): boolean {
  try {
    return parseEnabled(env.QUOTA_TARIFFS_WRITE_ENABLED, "QUOTA_TARIFFS_WRITE_ENABLED");
  } catch {
    return false;
  }
}

export function assertQuotaTariffsEnabled(env: Record<string, string | undefined> = process.env): void {
  if (!parseEnabled(env.QUOTA_TARIFFS_ENABLED, "QUOTA_TARIFFS_ENABLED")) {
    throw new QuotaTariffsConfigurationError("El módulo de tarifas está deshabilitado.", "DISABLED");
  }
}

export function assertQuotaTariffsWriteEnabled(env: Record<string, string | undefined> = process.env): void {
  assertQuotaTariffsEnabled(env);
  if (!parseEnabled(env.QUOTA_TARIFFS_WRITE_ENABLED, "QUOTA_TARIFFS_WRITE_ENABLED")) {
    throw new QuotaTariffsConfigurationError("La escritura de tarifas está deshabilitada.", "WRITE_DISABLED");
  }
}
