/**
 * Regla centralizada de exigibilidad de cuotas de membresia.
 *
 * Separa la informacion historica del SIE de la deuda efectivamente exigible:
 * una cuota con estado financiero DESCONOCIDA o con saldo inconsistente
 * (`financialDataQuality.saldoConsistente === false`) NO debe generar deuda,
 * cobros automaticos, restricciones de membresia ni bloqueos de carnet.
 *
 * No convierte la cuota en PAGADA ni la oculta: solo evita tratarla como deuda.
 */
export type QuotaExigibilityLike = {
  concept?: string | null;
  accountingStatus?: string | null;
  financialStatus?: string | null;
  financialDataQuality?: unknown;
};

/** Lee `saldoConsistente` del JSON de calidad financiera (si existe). */
export function readSaldoConsistente(quality: unknown): boolean | null {
  if (quality && typeof quality === "object") {
    const value = (quality as Record<string, unknown>).saldoConsistente;
    if (typeof value === "boolean") return value;
  }
  return null;
}

/** Cuota con informacion financiera no confiable (no debe ser exigible). */
export function isQuotaFinanciallyInconsistent(quota: QuotaExigibilityLike | null | undefined): boolean {
  if (!quota) return false;
  const financialStatus = String(quota.financialStatus ?? "").trim().toUpperCase();
  if (financialStatus === "DESCONOCIDA") return true;
  return readSaldoConsistente(quota.financialDataQuality) === false;
}

/**
 * Cuota de membresia exigible (deuda/pendiente legitima): concepto CUOTA,
 * estado contable PENDIENTE y sin inconsistencia financiera conocida.
 */
export function isQuotaDebtExigible(quota: QuotaExigibilityLike | null | undefined): boolean {
  if (!quota) return false;
  if (String(quota.concept ?? "").trim().toUpperCase() !== "CUOTA") return false;
  if (String(quota.accountingStatus ?? "").trim().toUpperCase() !== "PENDIENTE") return false;
  return !isQuotaFinanciallyInconsistent(quota);
}
