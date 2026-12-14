import type { QuotaHistoryRow } from "@/modules/afiliaciones/quotas/Models/QuotaAdmin";

export const INSCRIPTION_CONCEPT = "INSCRIPCION" as const;

const HISTORY_FILTER_KEYS = ["search", "year", "category", "accountingStatus", "financialStatus", "currency", "sort", "direction"] as const;

function buildHistoryParams(values: Record<string, string>, page: number, pageSize: number, paidOnly: boolean): URLSearchParams {
  const params = new URLSearchParams({ concept: INSCRIPTION_CONCEPT, page: String(page), pageSize: String(pageSize) });
  if (paidOnly) params.set("paidOnly", "true");
  for (const key of HISTORY_FILTER_KEYS) {
    const value = values[key]?.trim();
    if (value) params.set(key, value);
  }
  return params;
}

export function buildInscriptionHistoryParams(values: Record<string, string>, page: number, pageSize: number): URLSearchParams {
  return buildHistoryParams(values, page, pageSize, true);
}

/** Vista SIE: mismos registros reales, con opción de incluir ausentes en la última sincronización. */
export function buildSieHistoryParams(values: Record<string, string>, page: number, pageSize: number): URLSearchParams {
  const params = buildHistoryParams(values, page, pageSize, false);
  if (values.includeAbsent === "true") params.set("includeAbsent", "true");
  return params;
}

export function buildInscriptionExportParams(values: Record<string, string>): URLSearchParams {
  const params = new URLSearchParams({ type: "history", concept: INSCRIPTION_CONCEPT, paidOnly: "true" });
  for (const key of HISTORY_FILTER_KEYS) {
    const value = values[key]?.trim();
    if (value) params.set(key, value);
  }
  return params;
}

export function displayHistoryCurrency(row: QuotaHistoryRow): string {
  if (row.currencyNormalized === "USD") return "US$";
  if (row.currencyNormalized === "PEN") return "S/";
  return row.originalCurrency?.toUpperCase().includes("US$") ? "US$" : row.currency;
}

export function displayHistoryAmount(row: QuotaHistoryRow): string {
  if (row.concept === "INSCRIPCION" && row.paymentTotalAmount != null) {
    return `${displayHistoryCurrency(row)} ${Number(row.paymentTotalAmount).toFixed(2)}`;
  }
  if (row.contractVersion === "v2" && row.originalAmount == null) return "Dato no disponible";
  const amount = row.contractVersion === "v2" ? row.originalAmount : row.amount;
  if (amount == null) return "Dato no disponible";
  return `${displayHistoryCurrency(row)} ${Number(amount).toFixed(2)}`;
}

export function historyPeriodLabel(row: QuotaHistoryRow): string {
  const format = (value: string | null) => (value ? new Date(`${value}T00:00:00`).toLocaleDateString("es-PE", { day: "2-digit", month: "short", year: "numeric" }) : "");
  if (row.periodStart && row.periodEnd) return `${format(row.periodStart)} - ${format(row.periodEnd)}`;
  return format(row.periodStart ?? row.periodEnd) || "—";
}

/** Estado de sincronización institucional de una inscripción real. */
export function inscriptionSyncLabel(row: QuotaHistoryRow): string {
  if (!row.isPresentInLastSuccessfulSync) return "Pendiente de verificación";
  if (row.financialStatus === "DESCONOCIDA") return "Con incidencia";
  return "Sincronizada";
}

export function inscriptionSyncTone(row: QuotaHistoryRow): string {
  if (!row.isPresentInLastSuccessfulSync) return "border-amber-100 bg-amber-50 text-amber-700";
  if (row.financialStatus === "DESCONOCIDA") return "border-red-100 bg-red-50 text-red-700";
  return "border-emerald-100 bg-emerald-50 text-emerald-700";
}
