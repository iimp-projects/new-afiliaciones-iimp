import {
  naturalKey,
  type NormalizedTariff,
  type TariffImportPlan,
  type TariffPlanAction,
  type TariffPlanItem,
  type TariffRecord,
} from "../Models/QuotaTariff";

function emptyCounts(): Record<TariffPlanAction, number> {
  return {
    INSERT: 0,
    UPDATE: 0,
    UNCHANGED: 0,
    CONFLICT_MANUAL: 0,
    CONFLICT_RETIRED: 0,
    CONFLICT_INERT: 0,
  };
}

function sameAmount(a: string, b: string): boolean {
  return a === b;
}

/**
 * Plan puro de importación. No escribe. Decide por cada tarifa normalizada si
 * debe insertarse, actualizarse o quedar en conflicto, y detecta tarifas
 * locales que ya no están en el origen (sin proponer borrarlas).
 */
export function planTariffImport(
  normalized: readonly NormalizedTariff[],
  existing: readonly TariffRecord[],
): TariffImportPlan {
  const counts = emptyCounts();
  const items: TariffPlanItem[] = [];
  const existingByKey = new Map(existing.map((row) => [naturalKey(row.year, row.membershipCategory, row.variant, row.currency), row]));
  const expectedKeys = new Set<string>();

  for (const tariff of normalized) {
    const key = naturalKey(tariff.year, tariff.membershipCategory, tariff.variant, tariff.currency);
    expectedKeys.add(key);
    const current = existingByKey.get(key);

    if (!current) {
      counts.INSERT += 1;
      items.push({ action: "INSERT", tariff });
      continue;
    }

    if (current.source === "MANUAL") {
      counts.CONFLICT_MANUAL += 1;
      items.push({ action: "CONFLICT_MANUAL", tariff, existing: current, reason: "La tarifa fue modificada manualmente." });
      continue;
    }

    if (current.status === "RETIRED") {
      counts.CONFLICT_RETIRED += 1;
      items.push({ action: "CONFLICT_RETIRED", tariff, existing: current, reason: "La tarifa local está retirada." });
      continue;
    }

    if ((current.status === "INERT") !== (tariff.status === "INERT")) {
      counts.CONFLICT_INERT += 1;
      items.push({ action: "CONFLICT_INERT", tariff, existing: current, reason: "No se cambia el carácter operativo/inertes de la tarifa por importación." });
      continue;
    }

    if (current.currency === tariff.currency && sameAmount(current.amount, tariff.amount)) {
      counts.UNCHANGED += 1;
      items.push({ action: "UNCHANGED", tariff, existing: current });
      continue;
    }

    counts.UPDATE += 1;
    items.push({ action: "UPDATE", tariff, existing: current });
  }

  const missingInSource = existing.filter((row) => !expectedKeys.has(naturalKey(row.year, row.membershipCategory, row.variant, row.currency)));

  return { items, counts, missingInSource, issues: [] };
}
