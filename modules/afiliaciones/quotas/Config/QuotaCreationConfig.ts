export class QuotaCreationConfigurationError extends Error {
  public constructor(message: string, public readonly code: "DISABLED" | "INVALID") {
    super(message);
    this.name = "QuotaCreationConfigurationError";
  }
}

export function isQuotaCreationEnabled(env: Record<string, string | undefined> = process.env): boolean {
  try {
    return parseEnabled(env.QUOTA_CREATE_ENABLED);
  } catch {
    return false;
  }
}

export function assertQuotaCreationEnabled(env: Record<string, string | undefined> = process.env): void {
  if (!parseEnabled(env.QUOTA_CREATE_ENABLED)) {
    throw new QuotaCreationConfigurationError("La creación individual de cuotas está deshabilitada.", "DISABLED");
  }
}

function parseEnabled(value: string | undefined): boolean {
  if (value === undefined || value.trim() === "") return false;
  const normalized = value.trim().toLowerCase();
  if (normalized === "true" || normalized === "1") return true;
  if (normalized === "false" || normalized === "0") return false;
  throw new QuotaCreationConfigurationError("QUOTA_CREATE_ENABLED debe ser true o false.", "INVALID");
}
