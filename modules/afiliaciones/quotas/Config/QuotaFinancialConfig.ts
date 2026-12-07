export class QuotaFinancialConfigurationError extends Error {
  public constructor(message: string, public readonly code: "DISABLED" | "BACKFILL_DISABLED" | "INVALID") {
    super(message);
    this.name = "QuotaFinancialConfigurationError";
  }
}

function parseEnabled(value: string | undefined): boolean {
  if (value === undefined || value.trim() === "") return false;
  const normalized = value.trim().toLowerCase();
  if (normalized === "true" || normalized === "1") return true;
  if (normalized === "false" || normalized === "0") return false;
  return false;
}

export function isQuotaFinancialV2Enabled(env: Record<string, string | undefined> = process.env): boolean {
  return parseEnabled(env.QUOTA_FINANCIAL_V2_ENABLED);
}

export function isQuotaFinancialBackfillEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return parseEnabled(env.QUOTA_FINANCIAL_BACKFILL_ENABLED);
}

export function assertQuotaFinancialV2Enabled(env: Record<string, string | undefined> = process.env): void {
  if (!isQuotaFinancialV2Enabled(env)) {
    throw new QuotaFinancialConfigurationError("El contrato financiero v2 está deshabilitado.", "DISABLED");
  }
}

export function assertQuotaFinancialBackfillEnabled(env: Record<string, string | undefined> = process.env): void {
  assertQuotaFinancialV2Enabled(env);
  if (!isQuotaFinancialBackfillEnabled(env)) {
    throw new QuotaFinancialConfigurationError("El backfill financiero está deshabilitado.", "BACKFILL_DISABLED");
  }
}
