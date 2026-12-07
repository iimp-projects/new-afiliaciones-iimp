import type { QuotaTariffCategory, QuotaTariffVariant } from "@prisma/client";
import {
  compareDecimals,
  isNegativeDecimal,
  isPositiveDecimal,
  isZeroDecimal,
  normalizeDecimalString,
} from "./quotaTariffDecimal";
import {
  isValidYear,
  naturalKey,
  normalizeCurrency,
  type LegacyTariffRow,
  type NormalizationResult,
  type NormalizedTariff,
  type TariffIssue,
} from "../Models/QuotaTariff";

type VariantSpec = {
  category: QuotaTariffCategory;
  variant: QuotaTariffVariant;
  column: string;
  amount: string | null;
  currency: string | null;
  required: boolean;
  allowZero: boolean;
  operational: boolean;
};

function issue(
  code: string,
  severity: TariffIssue["severity"],
  year: number | null,
  column: string | null,
  message: string,
  payload?: unknown,
): TariffIssue {
  return { code, severity, legacyYear: year, legacyColumn: column, message, payload };
}

function parseAmount(
  raw: string | null,
  year: number | null,
  column: string,
  issues: TariffIssue[],
  options: { required: boolean; allowZero: boolean },
): string | null {
  if (raw == null || raw.trim() === "" || raw.trim().toUpperCase() === "NULL") {
    if (options.required) {
      issues.push(issue("MISSING_AMOUNT", "ERROR", year, column, `Falta el importe de ${column}.`));
    }
    return null;
  }
  const normalized = normalizeDecimalString(raw);
  if (normalized == null) {
    issues.push(issue("INVALID_AMOUNT", "ERROR", year, column, `El importe de ${column} no es un decimal válido.`, { raw }));
    return null;
  }
  if (isNegativeDecimal(normalized) || (!options.allowZero && isZeroDecimal(normalized))) {
    issues.push(
      issue(
        "INVALID_AMOUNT",
        "ERROR",
        year,
        column,
        options.allowZero
          ? `El importe de ${column} no puede ser negativo.`
          : `El importe de ${column} debe ser mayor que cero.`,
        { raw: normalized },
      ),
    );
    return null;
  }
  return normalized;
}

function parseCurrency(
  raw: string | null,
  year: number | null,
  column: string,
  issues: TariffIssue[],
): "PEN" | "USD" | null {
  const normalized = normalizeCurrency(raw);
  if (normalized == null) {
    issues.push(
      issue("INVALID_CURRENCY", "ERROR", year, column, `La moneda de ${column} no es reconocida.`, { raw }),
    );
  }
  return normalized;
}

export function normalizeLegacyTariffs(rows: readonly LegacyTariffRow[]): NormalizationResult {
  const issues: TariffIssue[] = [];
  const tariffs: NormalizedTariff[] = [];
  const seen = new Set<string>();
  let annualConfigurations = rows.length;
  let validAnnualConfigurations = 0;
  let variantsPresent = 0;

  for (const row of rows) {
    const year = row.year;
    if (year == null || !isValidYear(year)) {
      issues.push(issue("INVALID_YEAR", "ERROR", year, "TarAnno", "El año de la configuración no es válido.", { year }));
      continue;
    }

    const variants: VariantSpec[] = [
      {
        category: "ACTIVO",
        variant: "STANDARD",
        column: "TarMontAct",
        amount: row.amountActivo,
        currency: row.currencyActivo,
        required: true,
        allowZero: false,
        operational: true,
      },
      {
        category: "ACTIVO",
        variant: "COLLABORATOR",
        column: "TarMontCol",
        amount: row.amountColaborador,
        currency: row.currencyColaborador,
        required: false,
        allowZero: false,
        operational: true,
      },
      {
        category: "ESTUDIANTE",
        variant: "STUDENT",
        column: "TarMontEst",
        amount: row.amountEstudiante,
        currency: row.currencyEstudiante,
        required: true,
        allowZero: true,
        operational: true,
      },
      {
        category: "EG",
        variant: "OTHER",
        column: "TarMontEG",
        amount: row.amountEg,
        currency: row.currencyEg,
        required: false,
        allowZero: true,
        operational: false,
      },
    ];

    const present = variants.filter((variant) => variant.amount != null && variant.amount.trim() !== "" && variant.amount.trim().toUpperCase() !== "NULL");
    variantsPresent += present.length;
    if (present.length > 0) validAnnualConfigurations += 1;

    let activoAmount: string | null = null;
    let activoCurrency: "PEN" | "USD" | null = null;
    const yearTariffs: NormalizedTariff[] = [];

    for (const spec of variants) {
      if (spec.amount == null || spec.amount.trim() === "" || spec.amount.trim().toUpperCase() === "NULL") {
        if (spec.required) {
          issues.push(issue("MISSING_AMOUNT", "ERROR", year, spec.column, `Falta el importe de ${spec.column}.`));
        }
        continue;
      }

      if (!spec.operational && spec.amount.trim() === "0") {
        // EG con importe cero es un dato histórico inerte, no una exoneración.
      }

      const normalizedColaborador = spec.category === "ACTIVO" && spec.variant === "COLLABORATOR" ? normalizeDecimalString(spec.amount) : null;
      if (normalizedColaborador != null && isZeroDecimal(normalizedColaborador)) {
        issues.push(
          issue(
            "COLLABORATOR_ZERO_ABSENT",
            "INFO",
            year,
            spec.column,
            "El colaborador está en cero; se interpreta como ausente (no como tarifa gratuita).",
            { raw: spec.amount },
          ),
        );
        continue;
      }

      const amount = parseAmount(spec.amount, year, spec.column, issues, {
        required: spec.required,
        allowZero: spec.allowZero,
      });
      if (amount == null) continue;
      const currency = parseCurrency(spec.currency, year, spec.column, issues);
      if (currency == null) continue;

      if (spec.category === "ACTIVO" && spec.variant === "STANDARD") {
        activoAmount = amount;
        activoCurrency = currency;
      }

      yearTariffs.push({
        year,
        membershipCategory: spec.category,
        variant: spec.variant,
        amount,
        currency,
        status: spec.operational ? "ACTIVE" : "INERT",
        source: "SIE_ABTSO10",
        legacyTable: "ABTSO10",
        legacyYear: year,
        legacyColumn: spec.column,
        legacyCurrency: spec.currency,
      });
    }

    if (activoAmount != null && activoCurrency != null) {
      const colaborador = yearTariffs.find((tariff) => tariff.membershipCategory === "ACTIVO" && tariff.variant === "COLLABORATOR");
      if (colaborador && colaborador.currency === activoCurrency && compareDecimals(colaborador.amount, activoAmount) > 0) {
        issues.push(
          issue(
            "COLLABORATOR_GT_ACTIVO",
            "ERROR",
            year,
            "TarMontCol",
            "El importe del colaborador no puede ser mayor que el del Activo.",
            { colaborador: colaborador.amount, activo: activoAmount },
          ),
        );
        const index = yearTariffs.indexOf(colaborador);
        if (index >= 0) yearTariffs.splice(index, 1);
      }
    }

    for (const tariff of yearTariffs) {
      const key = naturalKey(tariff.year, tariff.membershipCategory, tariff.variant, tariff.currency);
      if (seen.has(key)) {
        issues.push(
          issue("DUPLICATE_SOURCE_KEY", "ERROR", year, tariff.legacyColumn, "La configuración produce una tarifa duplicada.", {
            key,
          }),
        );
        continue;
      }
      seen.add(key);
      tariffs.push(tariff);
    }
  }

  // Deduplicar configuraciones anuales contadas (si hubiera filas repetidas).
  const distinctYears = new Set(rows.map((row) => row.year).filter((year): year is number => year != null && isValidYear(year)));
  annualConfigurations = distinctYears.size || annualConfigurations;

  return {
    annualConfigurations,
    validAnnualConfigurations,
    variantsPresent,
    tariffs,
    issues,
  };
}

/** Utilidad para pruebas/diagnóstico: detecta si un importe es positivo sin float. */
export function hasPositiveAmount(value: string): boolean {
  const normalized = normalizeDecimalString(value);
  return normalized != null && isPositiveDecimal(normalized);
}
