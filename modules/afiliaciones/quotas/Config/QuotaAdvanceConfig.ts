function parseEnabled(value: string | undefined): boolean {
  if (value === undefined) return false;
  const normalized = value.trim().toLowerCase();
  if (normalized === "true" || normalized === "1") return true;
  return false;
}

/**
 * Nuevas funcionalidades ADVANCE-QUOTAS-IMPLEMENTATION-02.
 * Deshabilitadas por defecto hasta certificación. La simulación SIE solo puede
 * habilitarse en LOCAL (NODE_ENV distinto de production).
 */
export function isAdvanceQuotasEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return parseEnabled(env.ADVANCE_QUOTAS_ENABLED);
}

export function isAdvanceQuotasPaymentsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return isAdvanceQuotasEnabled(env) && parseEnabled(env.ADVANCE_QUOTAS_PAYMENTS_ENABLED);
}

export function isAdvanceQuotasGatewayEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return isAdvanceQuotasPaymentsEnabled(env) && parseEnabled(env.ADVANCE_QUOTAS_GATEWAY_ENABLED);
}

export function isAdvanceQuotasSimulationEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const isProduction = (env.NODE_ENV ?? "").trim().toLowerCase() === "production";
  return !isProduction && parseEnabled(env.ADVANCE_QUOTAS_SIMULATION_ENABLED);
}

export function isAdvanceQuotasNotificationsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return parseEnabled(env.ADVANCE_QUOTAS_NOTIFICATIONS_ENABLED);
}
