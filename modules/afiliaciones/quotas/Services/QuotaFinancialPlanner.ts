import type { AssociateQuotaRecord, NormalizedQuota, QuotaFinancialPayload } from "../Models/QuotaModels";

export type FinancialPlanAction = "MATCH" | "ENRICH" | "INSERT" | "MISSING_IN_TARGET" | "MISSING_IN_SOURCE" | "IDENTITY_CONFLICT";

export type FinancialDifferenceCode =
  | "FINANCIAL_DATA_PENDING"
  | "AMOUNT_MISMATCH"
  | "PAID_AMOUNT_MISMATCH"
  | "BALANCE_MISMATCH"
  | "PERIOD_MISMATCH"
  | "CURRENCY_MISMATCH"
  | "DOCUMENT_MISMATCH"
  | "FINANCIAL_STATUS_MISMATCH"
  | "IDENTITY_CONFLICT"
  | "INVALID_LEGACY_DATA";

export type FinancialPlanItem = {
  action: FinancialPlanAction;
  quota: NormalizedQuota;
  existing?: AssociateQuotaRecord;
  insertSourceKey?: string;
  differences: FinancialDifferenceCode[];
  reason?: string;
};

export type FinancialPlanIssue = {
  code: string;
  socCod: string;
  socPagIte: number | null;
  message: string;
};

export type FinancialPlan = {
  items: FinancialPlanItem[];
  counts: Record<FinancialPlanAction, number>;
  missingInSource: AssociateQuotaRecord[];
  issues: FinancialPlanIssue[];
};

function emptyCounts(): Record<FinancialPlanAction, number> {
  return { MATCH: 0, ENRICH: 0, INSERT: 0, MISSING_IN_TARGET: 0, MISSING_IN_SOURCE: 0, IDENTITY_CONFLICT: 0 };
}

function sameMoney(a: string | null | undefined, b: string | null | undefined): boolean {
  return (a ?? null) === (b ?? null);
}

function sameDate(a: string | null | undefined, b: string | null | undefined): boolean {
  return (a ?? null) === (b ?? null);
}

export function compareFinancialDifferences(existing: AssociateQuotaRecord, incoming: QuotaFinancialPayload): FinancialDifferenceCode[] {
  const differences: FinancialDifferenceCode[] = [];
  const pending = existing.contractVersion !== "v2"
    || existing.originalAmount == null
    || existing.paidAmount == null
    || existing.balanceAmount == null
    || existing.financialStatus == null
    || existing.legacyKey == null;
  if (pending) differences.push("FINANCIAL_DATA_PENDING");
  // Un valor NULL en SIE significa "desconocido": no se compara ni se
  // sobrescribe. Así se preservan pagos/saldos locales ya conocidos cuando la
  // fuente no los informa.
  if (incoming.originalAmount != null && !sameMoney(existing.originalAmount, incoming.originalAmount)) differences.push("AMOUNT_MISMATCH");
  if (incoming.paidAmount != null && !sameMoney(existing.paidAmount, incoming.paidAmount)) differences.push("PAID_AMOUNT_MISMATCH");
  if (incoming.balanceAmount != null && !sameMoney(existing.balanceAmount, incoming.balanceAmount)) differences.push("BALANCE_MISMATCH");
  if ((incoming.originalCurrency != null || incoming.currencyNormalized != null)
    && ((existing.originalCurrency ?? null) !== (incoming.originalCurrency ?? null)
      || (existing.currencyNormalized ?? null) !== (incoming.currencyNormalized ?? null))) {
    differences.push("CURRENCY_MISMATCH");
  }
  if (existing.financialStatus !== incoming.financialStatus) differences.push("FINANCIAL_STATUS_MISMATCH");
  if ((incoming.periodStart != null || incoming.periodEnd != null)
    && (!sameDate(existing.periodStart, incoming.periodStart) || !sameDate(existing.periodEnd, incoming.periodEnd))) {
    differences.push("PERIOD_MISMATCH");
  }
  if ((incoming.documentTypeCode != null || incoming.documentSerie != null || incoming.documentNumber != null || incoming.documentDate != null)
    && ((existing.documentTypeCode ?? null) !== (incoming.documentTypeCode ?? null)
      || (existing.receiptSerie ?? null) !== (incoming.documentSerie ?? null)
      || (existing.receiptNumber ?? null) !== (incoming.documentNumber ?? null)
      || (existing.documentDate ?? null) !== (incoming.documentDate ?? null))) {
    differences.push("DOCUMENT_MISMATCH");
  }
  return [...new Set(differences)];
}

function findNatural(existing: readonly AssociateQuotaRecord[], quota: NormalizedQuota, code: string): AssociateQuotaRecord[] {
  return existing.filter((row) =>
    (row.socCod === code || row.institutionalCode === code)
    && row.year === quota.year
    && row.concept === quota.concept
    && row.quotaNumber === quota.quotaNumber);
}

export function planFinancialEnrichment(
  quotas: readonly NormalizedQuota[],
  existing: readonly AssociateQuotaRecord[],
  options: { allowHistoricalInsert?: boolean } = {},
): FinancialPlan {
  const counts = emptyCounts();
  const items: FinancialPlanItem[] = [];
  const issues: FinancialPlanIssue[] = [];
  const usedExisting = new Set<number>();
  const usedV2Keys = new Set<string>();

  for (const quota of quotas) {
    if (!quota.financial) {
      issues.push({ code: "INVALID_LEGACY_DATA", socCod: "", socPagIte: null, message: "Cuota sin payload financiero v2." });
      continue;
    }
    const financial = quota.financial;
    usedV2Keys.add(financial.legacyKey);
    const byLegacy = existing.find((row) => row.legacyKey === financial.legacyKey);
    const bySource = financial.fallbackSourceKey ? existing.find((row) => row.sourceKey === financial.fallbackSourceKey) : undefined;
    const natural = findNatural(existing, quota, financial.socCod);
    const match = byLegacy ?? bySource ?? (natural.length === 1 ? natural[0] : null);

    if (!match && natural.length > 1) {
      counts.IDENTITY_CONFLICT += 1;
      items.push({ action: "IDENTITY_CONFLICT", quota, differences: ["IDENTITY_CONFLICT"], reason: "Multiples cuotas locales coinciden por identidad natural." });
      issues.push({ code: "IDENTITY_CONFLICT", socCod: financial.socCod, socPagIte: financial.socPagIte, message: "Multiples cuotas locales coinciden por identidad natural." });
      continue;
    }

    if (match) {
      if (match.legacyKey != null && match.legacyKey !== financial.legacyKey) {
        counts.IDENTITY_CONFLICT += 1;
        items.push({ action: "IDENTITY_CONFLICT", quota, existing: match, differences: ["IDENTITY_CONFLICT"], reason: "La cuota local ya pertenece a otra clave legacy." });
        issues.push({ code: "IDENTITY_CONFLICT", socCod: financial.socCod, socPagIte: financial.socPagIte, message: "La cuota local ya pertenece a otra clave legacy." });
        continue;
      }
      // Una cuota nativa (u otro proveedor) nunca se reescribe con datos SIE.
      if (match.provider != null && match.provider !== quota.provider) {
        counts.IDENTITY_CONFLICT += 1;
        items.push({ action: "IDENTITY_CONFLICT", quota, existing: match, differences: ["IDENTITY_CONFLICT"], reason: "La cuota local es nativa de Afiliaciones y esta protegida." });
        issues.push({ code: "IDENTITY_CONFLICT", socCod: financial.socCod, socPagIte: financial.socPagIte, message: "La cuota local es nativa de Afiliaciones y esta protegida." });
        continue;
      }
      // Evita asignar la cuota al código equivocado cuando la fila ya esta
      // etiquetada con otro código institucional: eso requiere reparacion de
      // identidad explicita, no un enriquecimiento ciego.
      const currentCode = match.socCod ?? match.institutionalCode ?? null;
      if (currentCode != null && currentCode !== financial.socCod) {
        counts.IDENTITY_CONFLICT += 1;
        items.push({ action: "IDENTITY_CONFLICT", quota, existing: match, differences: ["IDENTITY_CONFLICT"], reason: `La cuota local esta etiquetada con otro codigo (${currentCode}).` });
        issues.push({ code: "IDENTITY_CONFLICT", socCod: financial.socCod, socPagIte: financial.socPagIte, message: `La cuota local esta etiquetada con otro codigo (${currentCode}).` });
        continue;
      }
      usedExisting.add(match.id);
      const differences = compareFinancialDifferences(match, financial);
      const action: FinancialPlanAction = differences.length === 0 ? "MATCH" : "ENRICH";
      counts[action] += 1;
      items.push({ action, quota, existing: match, differences });
      continue;
    }

    if (options.allowHistoricalInsert) {
      const insertSourceKey = existing.some((row) => row.sourceKey === quota.sourceKey) ? financial.legacyKey : quota.sourceKey;
      counts.INSERT += 1;
      items.push({ action: "INSERT", quota, insertSourceKey, differences: [] });
      continue;
    }

    counts.MISSING_IN_TARGET += 1;
    items.push({ action: "MISSING_IN_TARGET", quota, differences: [] });
    issues.push({ code: "MISSING_IN_TARGET", socCod: financial.socCod, socPagIte: financial.socPagIte, message: "La cuota existe en SIE v2 y no en Afiliaciones; no se inserta sin autorizacion." });
  }

  const missingInSource = existing.filter((row) => {
    if (usedExisting.has(row.id)) return false;
    const code = row.socCod ?? row.institutionalCode ?? "";
    if (!usedV2Keys.has(row.legacyKey ?? "")) {
      return true;
    }
    return code !== "" && !quotas.some((quota) => quota.financial?.socCod === code && quota.financial.socPagIte === row.socPagIte);
  });
  counts.MISSING_IN_SOURCE = missingInSource.length;
  return { items, counts, missingInSource, issues };
}
