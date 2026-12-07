import type {
  QuotaTariffCategory,
  QuotaTariffImportStatus,
  QuotaTariffIssueSeverity,
  QuotaTariffSource,
  QuotaTariffStatus,
  QuotaTariffVariant,
} from "@prisma/client";

export const TARIFF_CURRENCIES = ["PEN", "USD"] as const;
export type TariffCurrency = (typeof TARIFF_CURRENCIES)[number];

export const MANUAL_TARIFF_CURRENCIES: readonly TariffCurrency[] = ["PEN"];

export const TARIFF_CATEGORY_LABELS: Record<QuotaTariffCategory, string> = {
  ACTIVO: "Activo",
  ESTUDIANTE: "Estudiante",
  EG: "EG (histórico)",
  OTHER: "Otra",
};

export const TARIFF_VARIANT_LABELS: Record<QuotaTariffVariant, string> = {
  STANDARD: "Estándar",
  COLLABORATOR: "Colaborador",
  STUDENT: "Estudiante",
  OTHER: "Otra",
};

export const TARIFF_STATUS_LABELS: Record<QuotaTariffStatus, string> = {
  ACTIVE: "Activa",
  RETIRED: "Retirada",
  INERT: "Inerte",
};

export const TARIFF_SOURCE_LABELS: Record<QuotaTariffSource, string> = {
  SIE_ABTSO10: "ABTSO10",
  MANUAL: "Manual",
  IMPORT: "Importación",
};

export const TARIFF_IMPORT_STATUS_LABELS: Record<QuotaTariffImportStatus, string> = {
  PENDING: "Pendiente",
  RUNNING: "En proceso",
  SUCCEEDED: "Completada",
  PARTIAL: "Parcial",
  FAILED: "Fallida",
};

export const TARIFF_ISSUE_LABELS: Record<string, string> = {
  INVALID_YEAR: "Año inválido",
  INVALID_AMOUNT: "Importe inválido",
  INVALID_CURRENCY: "Moneda inválida",
  MISSING_AMOUNT: "Importe faltante",
  COLLABORATOR_GT_ACTIVO: "Colaborador mayor que Activo",
  COLLABORATOR_ZERO_ABSENT: "Colaborador en cero (ausente)",
  DUPLICATE_SOURCE_KEY: "Clave duplicada en el origen",
  LOCAL_NOT_IN_SOURCE: "Tarifa local ausente en el origen",
};

export type LegacyTariffRow = {
  year: number | null;
  amountActivo: string | null;
  currencyActivo: string | null;
  amountColaborador: string | null;
  currencyColaborador: string | null;
  amountEstudiante: string | null;
  currencyEstudiante: string | null;
  amountEg: string | null;
  currencyEg: string | null;
};

export type NormalizedTariff = {
  year: number;
  membershipCategory: QuotaTariffCategory;
  variant: QuotaTariffVariant;
  amount: string;
  currency: TariffCurrency;
  status: QuotaTariffStatus;
  source: QuotaTariffSource;
  legacyTable: "ABTSO10";
  legacyYear: number;
  legacyColumn: string;
  legacyCurrency: string | null;
};

export type TariffIssue = {
  code: string;
  severity: QuotaTariffIssueSeverity;
  legacyYear: number | null;
  legacyColumn: string | null;
  message: string;
  payload?: unknown;
};

export type NormalizationResult = {
  annualConfigurations: number;
  validAnnualConfigurations: number;
  variantsPresent: number;
  tariffs: NormalizedTariff[];
  issues: TariffIssue[];
};

export type TariffRecord = {
  id: number;
  year: number;
  membershipCategory: QuotaTariffCategory;
  variant: QuotaTariffVariant;
  amount: string;
  currency: string;
  source: QuotaTariffSource;
  status: QuotaTariffStatus;
  legacyYear: number | null;
  legacyColumn: string | null;
  legacyCurrency: string | null;
  updatedAt: Date | string;
};

export type TariffPlanAction =
  | "INSERT"
  | "UPDATE"
  | "UNCHANGED"
  | "CONFLICT_MANUAL"
  | "CONFLICT_RETIRED"
  | "CONFLICT_INERT";

export type TariffPlanItem = {
  action: TariffPlanAction;
  tariff: NormalizedTariff;
  existing?: TariffRecord;
  reason?: string;
};

export type TariffImportPlan = {
  items: TariffPlanItem[];
  counts: Record<TariffPlanAction, number>;
  missingInSource: TariffRecord[];
  issues: TariffIssue[];
};

export type TariffDifferenceCode =
  | "MISSING_IN_SOURCE"
  | "MISSING_IN_TARGET"
  | "AMOUNT_MISMATCH"
  | "CURRENCY_MISMATCH"
  | "STATUS_MISMATCH"
  | "INVALID_LEGACY_DATA"
  | "MANUAL_OVERRIDE";

export type TariffDifference = {
  code: TariffDifferenceCode;
  year: number;
  membershipCategory: QuotaTariffCategory;
  variant: QuotaTariffVariant;
  currency: string;
  sourceAmount: string | null;
  targetAmount: string | null;
  detail: string;
};

export type TariffReconciliationReport = {
  generatedAt: string;
  source: {
    annualConfigurations: number;
    variantsPresent: number;
    normalizedTariffs: number;
    invalidVariants: number;
    invalidYearConfigurations: number;
  };
  target: { totalTariffs: number };
  matched: number;
  explained: number;
  unexplained: number;
  differences: TariffDifference[];
  notes: TariffIssue[];
  byCode: Record<string, number>;
};

export type TariffYearRow = {
  id: number;
  category: QuotaTariffCategory;
  variant: QuotaTariffVariant;
  amount: string;
  currency: string;
  status: QuotaTariffStatus;
  source: QuotaTariffSource;
  updatedAt: string;
};

export type TariffHistoryEntry = {
  id: number;
  tariffId: number;
  previousAmount: string | null;
  newAmount: string;
  previousCurrency: string | null;
  newCurrency: string;
  previousStatus: QuotaTariffStatus | null;
  newStatus: QuotaTariffStatus;
  reason: string | null;
  source: QuotaTariffSource;
  changedByName: string | null;
  correlationId: string | null;
  createdAt: string;
  year: number;
  membershipCategory: QuotaTariffCategory;
  variant: QuotaTariffVariant;
};

export type TariffYearConfig = {
  year: number;
  activo: string | null;
  colaborador: string | null;
  estudiante: string | null;
  currency: string;
  status: "ACTIVE" | "RETIRED" | "MIXED";
  updatedAt: string | null;
  rows: TariffYearRow[];
};

export type TariffListQuery = {
  page: number;
  pageSize: number;
  year?: number;
  status?: QuotaTariffStatus;
  currency?: string;
  search?: string;
};

export type TariffListResult = {
  items: TariffYearConfig[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
};

export type TariffImportPreview = {
  annualConfigurations: number;
  variantsPresent: number;
  normalizedTariffs: number;
  issues: TariffIssue[];
  counts: Record<TariffPlanAction, number>;
  missingInSource: number;
  sample: Array<{
    year: number;
    category: QuotaTariffCategory;
    variant: QuotaTariffVariant;
    amount: string;
    currency: string;
    action: TariffPlanAction;
    reason?: string;
  }>;
};

export type TariffImportExecution = {
  runId: number;
  status: QuotaTariffImportStatus;
  rowsRead: number;
  rowsExpected: number;
  rowsInserted: number;
  rowsUpdated: number;
  rowsUnchanged: number;
  rowsSkipped: number;
  rowsFailed: number;
  conflicts: number;
  issues: TariffIssue[];
};

export type QuotaTariffErrorCode =
  | "FEATURE_DISABLED"
  | "WRITE_DISABLED"
  | "INVALID_INPUT"
  | "NOT_FOUND"
  | "CONFLICT"
  | "YEAR_ALREADY_EXISTS"
  | "IN_USE"
  | "EG_NOT_EDITABLE"
  | "SIE_UNAVAILABLE"
  | "RATE_LIMITED"
  | "INTERNAL";

export class QuotaTariffError extends Error {
  public constructor(
    message: string,
    public readonly code: QuotaTariffErrorCode,
    public readonly status: 400 | 404 | 409 | 429 | 503,
  ) {
    super(message);
    this.name = "QuotaTariffError";
  }
}

export function normalizeCurrency(value: string | null | undefined): TariffCurrency | null {
  if (value == null) return null;
  const normalized = value.trim().toUpperCase();
  if (normalized === "" || normalized === "NULL") return null;
  if (normalized === "PEN" || normalized === "S/." || normalized === "S/" || normalized === "SOLES") return "PEN";
  if (normalized === "USD" || normalized === "US$" || normalized === "DOLARES" || normalized === "DÓLARES") return "USD";
  return null;
}

export function displayCurrency(currency: string | null | undefined): string {
  return normalizeCurrency(currency) === "USD" ? "US$" : "S/";
}

export function formatTariffAmount(amount: string | null | undefined, currency: string | null | undefined): string {
  if (amount == null || amount === "") return "Sin tarifa";
  const value = Number(amount);
  if (!Number.isFinite(value)) return "Sin tarifa";
  const formatted = new Intl.NumberFormat("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
  return `${displayCurrency(currency)} ${formatted}`;
}

export function naturalKey(year: number, category: QuotaTariffCategory, variant: QuotaTariffVariant, currency: string): string {
  return `${year}|${category}|${variant}|${currency}`;
}

export function isValidYear(year: number): boolean {
  return Number.isSafeInteger(year) && year >= 1900 && year <= 2100;
}
