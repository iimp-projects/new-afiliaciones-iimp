import type { QuotaTariffCategory, QuotaTariffSource, QuotaTariffStatus, QuotaTariffVariant } from "@prisma/client";
import {
  TARIFF_CATEGORY_LABELS,
  TARIFF_SOURCE_LABELS,
  TARIFF_STATUS_LABELS,
  TARIFF_VARIANT_LABELS,
  displayCurrency,
  formatTariffAmount,
} from "../Models/QuotaTariff";

export { formatDate, formatDateTime } from "../../Components/quotaUi";

export function tariffMoney(amount: string | null, currency: string | null | undefined): string {
  if (amount == null || amount === "") return "Sin tarifa";
  return formatTariffAmount(amount, currency);
}

export function currencyDisplay(currency: string | null | undefined): string {
  return displayCurrency(currency);
}

export function categoryLabel(category: QuotaTariffCategory, variant: QuotaTariffVariant): string {
  return `${TARIFF_CATEGORY_LABELS[category]} · ${TARIFF_VARIANT_LABELS[variant]}`;
}

export function statusLabel(status: QuotaTariffStatus): string {
  return TARIFF_STATUS_LABELS[status];
}

export function statusTone(status: QuotaTariffStatus): string {
  if (status === "ACTIVE") return "border-emerald-100 bg-emerald-50 text-emerald-700";
  if (status === "RETIRED") return "border-rose-100 bg-rose-50 text-rose-700";
  return "border-slate-200 bg-slate-50 text-slate-500";
}

export function sourceLabel(source: QuotaTariffSource): string {
  return TARIFF_SOURCE_LABELS[source] ?? source;
}

export function isHistoricalYear(year: number, reference = new Date().getFullYear()): boolean {
  return year < reference;
}

export function isFutureYear(year: number, reference = new Date().getFullYear()): boolean {
  return year > reference;
}

export function isCurrentYear(year: number, reference = new Date().getFullYear()): boolean {
  return year === reference;
}

export function planActionLabel(action: string): string {
  if (action === "INSERT") return "Nueva";
  if (action === "UPDATE") return "Actualiza";
  if (action === "UNCHANGED") return "Sin cambio";
  if (action === "CONFLICT_MANUAL") return "Conflicto (manual)";
  if (action === "CONFLICT_RETIRED") return "Conflicto (retirada)";
  if (action === "CONFLICT_INERT") return "Conflicto (inerte)";
  return action;
}

export function differenceLabel(code: string): string {
  const labels: Record<string, string> = {
    MISSING_IN_SOURCE: "Falta en el origen",
    MISSING_IN_TARGET: "Falta en Afiliaciones",
    AMOUNT_MISMATCH: "Importe distinto",
    CURRENCY_MISMATCH: "Moneda distinta",
    STATUS_MISMATCH: "Estado distinto",
    INVALID_LEGACY_DATA: "Dato legacy inválido",
    MANUAL_OVERRIDE: "Modificación manual",
  };
  return labels[code] ?? code;
}

export function issueLabel(code: string): string {
  const labels: Record<string, string> = {
    INVALID_YEAR: "Año inválido",
    INVALID_AMOUNT: "Importe inválido",
    INVALID_CURRENCY: "Moneda inválida",
    MISSING_AMOUNT: "Importe faltante",
    COLLABORATOR_GT_ACTIVO: "Colaborador mayor que Activo",
    COLLABORATOR_ZERO_ABSENT: "Colaborador en cero (ausente)",
    DUPLICATE_SOURCE_KEY: "Clave duplicada en origen",
    LOCAL_NOT_IN_SOURCE: "Tarifa local ausente en origen",
  };
  return labels[code] ?? code;
}
