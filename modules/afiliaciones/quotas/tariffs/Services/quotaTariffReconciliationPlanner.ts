import type { QuotaTariffCategory, QuotaTariffVariant } from "@prisma/client";
import {
  naturalKey,
  type NormalizedTariff,
  type TariffDifference,
  type TariffIssue,
  type TariffReconciliationReport,
  type TariffRecord,
} from "../Models/QuotaTariff";

function columnToCategoryVariant(column: string | null): { category: QuotaTariffCategory; variant: QuotaTariffVariant } {
  switch (column) {
    case "TarMontAct":
      return { category: "ACTIVO", variant: "STANDARD" };
    case "TarMontCol":
      return { category: "ACTIVO", variant: "COLLABORATOR" };
    case "TarMontEst":
      return { category: "ESTUDIANTE", variant: "STUDENT" };
    case "TarMontEG":
      return { category: "EG", variant: "OTHER" };
    default:
      return { category: "OTHER", variant: "OTHER" };
  }
}

function difference(
  code: TariffDifference["code"],
  tariff: Pick<NormalizedTariff, "year" | "membershipCategory" | "variant" | "currency">,
  sourceAmount: string | null,
  targetAmount: string | null,
  detail: string,
): TariffDifference {
  return {
    code,
    year: tariff.year,
    membershipCategory: tariff.membershipCategory,
    variant: tariff.variant,
    currency: tariff.currency,
    sourceAmount,
    targetAmount,
    detail,
  };
}

export function buildReconciliationReport(input: {
  normalized: readonly NormalizedTariff[];
  existing: readonly TariffRecord[];
  issues: readonly TariffIssue[];
  annualConfigurations: number;
  variantsPresent: number;
  generatedAt: Date;
}): TariffReconciliationReport {
  const differences: TariffDifference[] = [];
  const notes: TariffIssue[] = [];
  const existingByKey = new Map(input.existing.map((row) => [naturalKey(row.year, row.membershipCategory, row.variant, row.currency), row]));
  const existingByVariant = new Map<string, TariffRecord>();
  for (const row of input.existing) {
    const key = `${row.year}|${row.membershipCategory}|${row.variant}`;
    if (!existingByVariant.has(key)) existingByVariant.set(key, row);
  }
  const usedExistingIds = new Set<number>();
  const expectedKeys = new Set<string>();
  let matched = 0;

  for (const tariff of input.normalized) {
    const key = naturalKey(tariff.year, tariff.membershipCategory, tariff.variant, tariff.currency);
    expectedKeys.add(key);
    const current = existingByKey.get(key) ?? existingByVariant.get(`${tariff.year}|${tariff.membershipCategory}|${tariff.variant}`);

    if (!current) {
      differences.push(difference("MISSING_IN_TARGET", tariff, tariff.amount, null, "La tarifa existe en ABTSO10 y no en Afiliaciones."));
      continue;
    }
    usedExistingIds.add(current.id);
    if (current.source === "MANUAL") {
      differences.push(difference("MANUAL_OVERRIDE", tariff, tariff.amount, current.amount, "La tarifa local fue modificada manualmente; se reporta, no se corrige."));
      continue;
    }
    if (current.currency !== tariff.currency) {
      differences.push(difference("CURRENCY_MISMATCH", tariff, tariff.amount, current.amount, `Moneda origen ${tariff.currency} vs destino ${current.currency}.`));
      continue;
    }
    if (current.status !== tariff.status) {
      differences.push(difference("STATUS_MISMATCH", tariff, tariff.amount, current.amount, `Estado origen ${tariff.status} vs destino ${current.status}.`));
      continue;
    }
    if (current.amount !== tariff.amount) {
      differences.push(difference("AMOUNT_MISMATCH", tariff, tariff.amount, current.amount, "El importe no coincide."));
      continue;
    }
    matched += 1;
  }

  for (const row of input.existing) {
    if (usedExistingIds.has(row.id)) continue;
    const key = naturalKey(row.year, row.membershipCategory, row.variant, row.currency);
    if (expectedKeys.has(key)) continue;
    differences.push(
      difference(
        "MISSING_IN_SOURCE",
        { year: row.year, membershipCategory: row.membershipCategory, variant: row.variant, currency: row.currency as NormalizedTariff["currency"] },
        null,
        row.amount,
        "La tarifa existe en Afiliaciones y no en la foto del origen.",
      ),
    );
  }

  const invalidYearConfigurations = input.issues.filter((issue) => issue.code === "INVALID_YEAR").length;
  for (const issue of input.issues) {
    if (issue.code === "INVALID_YEAR") {
      const { category, variant } = columnToCategoryVariant(issue.legacyColumn);
      differences.push({
        code: "INVALID_LEGACY_DATA",
        year: issue.legacyYear ?? 0,
        membershipCategory: category,
        variant,
        currency: "PEN",
        sourceAmount: null,
        targetAmount: null,
        detail: issue.message,
      });
      continue;
    }
    if (issue.severity === "INFO") {
      notes.push(issue);
      continue;
    }
    if (issue.severity === "ERROR" && issue.legacyColumn != null) {
      const { category, variant } = columnToCategoryVariant(issue.legacyColumn);
      differences.push({
        code: "INVALID_LEGACY_DATA",
        year: issue.legacyYear ?? 0,
        membershipCategory: category,
        variant,
        currency: "PEN",
        sourceAmount: null,
        targetAmount: null,
        detail: issue.message,
      });
    }
  }

  const byCode: Record<string, number> = {
    MISSING_IN_SOURCE: 0,
    MISSING_IN_TARGET: 0,
    AMOUNT_MISMATCH: 0,
    CURRENCY_MISMATCH: 0,
    STATUS_MISMATCH: 0,
    INVALID_LEGACY_DATA: 0,
    MANUAL_OVERRIDE: 0,
  };
  for (const item of differences) byCode[item.code] = (byCode[item.code] ?? 0) + 1;

  const sourceExplained = matched + differences.filter((item) => item.code !== "MISSING_IN_SOURCE").length + notes.length;
  const expectedVariants = input.variantsPresent + invalidYearConfigurations;
  const unexplained = Math.max(0, expectedVariants - sourceExplained);

  return {
    generatedAt: input.generatedAt.toISOString(),
    source: {
      annualConfigurations: input.annualConfigurations,
      variantsPresent: input.variantsPresent,
      normalizedTariffs: input.normalized.length,
      invalidVariants: input.issues.filter((issue) => issue.severity === "ERROR" && issue.legacyColumn != null).length,
      invalidYearConfigurations,
    },
    target: { totalTariffs: input.existing.length },
    matched,
    explained: sourceExplained,
    unexplained,
    differences,
    notes,
    byCode,
  };
}
