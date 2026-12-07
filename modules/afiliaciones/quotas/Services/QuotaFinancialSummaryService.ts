import { Prisma, type QuotaAccountingStatus, type QuotaConcept } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { QuotaFinancialRow, QuotaFinancialSummary as QuotaFinancialSummaryModel, QuotaMoneyTotal } from "../Models/QuotaFinancialSummary";

type Bucket = { count: number; amount: Prisma.Decimal };

export type FinancialCurrencySummary = {
  currency: string;
  total: number;
  enriched: number;
  originalTotal: string | null;
  paidTotal: string | null;
  reliableBalance: string | null;
  paid: number;
  partial: number;
  pending: number;
  exonerated: number;
  annulled: number;
  unknown: number;
  dataUnknown: number;
  inconsistent: number;
  withIssues: number;
};

export type QuotaFinancialSummary = {
  generatedAt: string;
  byCurrency: FinancialCurrencySummary[];
};

type Row = {
  currency: string;
  total: number;
  enriched: number;
  original_total: string | null;
  paid_total: string | null;
  reliable_balance: string | null;
  paid: number;
  partial: number;
  pending: number;
  exonerated: number;
  annulled: number;
  unknown: number;
  data_unknown: number;
  inconsistent: number;
  with_issues: number;
};

export class QuotaFinancialSummaryService {
  /** Agregacion pura de importes sin mezclar monedas (contrato historico). */
  public summarize(rows: readonly QuotaFinancialRow[]): QuotaFinancialSummaryModel {
    const byCurrency = new Map<string, Bucket>();
    const byConcept = new Map<string, Bucket & { concept: QuotaConcept; currency: string; accountingStatus: QuotaAccountingStatus }>();
    const byYear = new Map<string, Bucket & { year: number; currency: string }>();
    for (const row of rows) {
      this.add(byCurrency, row.currency, row.amount);
      const conceptKey = `${row.concept}|${row.currency}|${row.accountingStatus}`;
      const conceptBucket = byConcept.get(conceptKey) ?? { count: 0, amount: new Prisma.Decimal(0), concept: row.concept, currency: row.currency, accountingStatus: row.accountingStatus };
      conceptBucket.count += 1;
      conceptBucket.amount = conceptBucket.amount.plus(new Prisma.Decimal(row.amount));
      byConcept.set(conceptKey, conceptBucket);
      const yearKey = `${row.year}|${row.currency}`;
      const yearBucket = byYear.get(yearKey) ?? { count: 0, amount: new Prisma.Decimal(0), year: row.year, currency: row.currency };
      yearBucket.count += 1;
      yearBucket.amount = yearBucket.amount.plus(new Prisma.Decimal(row.amount));
      byYear.set(yearKey, yearBucket);
    }
    return {
      byCurrency: Object.fromEntries([...byCurrency.entries()].map(([currency, bucket]) => [currency, this.total(bucket)])),
      byConceptCurrencyStatus: [...byConcept.values()]
        .map((bucket) => ({ concept: bucket.concept, currency: bucket.currency, accountingStatus: bucket.accountingStatus, ...this.total(bucket) }))
        .sort((a, b) => a.currency.localeCompare(b.currency) || a.concept.localeCompare(b.concept) || a.accountingStatus.localeCompare(b.accountingStatus)),
      byYearCurrency: [...byYear.values()]
        .map((bucket) => ({ year: bucket.year, currency: bucket.currency, ...this.total(bucket) }))
        .sort((a, b) => a.year - b.year || a.currency.localeCompare(b.currency)),
    };
  }

  public async getSummary(): Promise<QuotaFinancialSummary> {
    const rows = await prisma.$queryRaw<Row[]>`
      SELECT
        CASE
          WHEN currency_normalized = 'USD' THEN 'USD'
          WHEN currency_normalized = 'PEN' THEN 'PEN'
          WHEN UPPER(COALESCE(original_currency, currency)) LIKE '%US$%' OR currency = 'US$' THEN 'USD'
          ELSE 'PEN'
        END AS currency,
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE contract_version = 'v2')::int AS enriched,
        SUM(original_amount)::text AS original_total,
        SUM(paid_amount)::text AS paid_total,
        SUM(balance_amount) FILTER (WHERE (financial_data_quality->>'saldoConsistente')::boolean IS TRUE)::text AS reliable_balance,
        COUNT(*) FILTER (WHERE financial_status = 'PAGADA')::int AS paid,
        COUNT(*) FILTER (WHERE financial_status = 'PARCIAL')::int AS partial,
        COUNT(*) FILTER (WHERE financial_status = 'PENDIENTE')::int AS pending,
        COUNT(*) FILTER (WHERE financial_status = 'EXONERADA')::int AS exonerated,
        COUNT(*) FILTER (WHERE financial_status = 'ANULADA')::int AS annulled,
        COUNT(*) FILTER (WHERE financial_status IS NULL OR financial_status = 'DESCONOCIDA')::int AS unknown,
        COUNT(*) FILTER (WHERE original_amount IS NULL OR paid_amount IS NULL OR balance_amount IS NULL)::int AS data_unknown,
        COUNT(*) FILTER (WHERE (financial_data_quality->>'saldoConsistente')::boolean IS FALSE)::int AS inconsistent,
        COUNT(*) FILTER (WHERE financial_status IS NOT NULL AND jsonb_array_length(COALESCE(financial_data_quality->'indicators', '[]'::jsonb)) > 0)::int AS with_issues
      FROM associate_quotas
      GROUP BY 1
      ORDER BY 1
    `;
    return {
      generatedAt: new Date().toISOString(),
      byCurrency: rows.map((row) => ({
        currency: row.currency,
        total: row.total,
        enriched: row.enriched,
        originalTotal: row.original_total,
        paidTotal: row.paid_total,
        reliableBalance: row.reliable_balance,
        paid: row.paid,
        partial: row.partial,
        pending: row.pending,
        exonerated: row.exonerated,
        annulled: row.annulled,
        unknown: row.unknown,
        dataUnknown: row.data_unknown,
        inconsistent: row.inconsistent,
        withIssues: row.with_issues,
      })),
    };
  }

  private add(map: Map<string, Bucket>, currency: string, amount: string): void {
    const bucket = map.get(currency) ?? { count: 0, amount: new Prisma.Decimal(0) };
    bucket.count += 1;
    bucket.amount = bucket.amount.plus(new Prisma.Decimal(amount));
    map.set(currency, bucket);
  }

  private total(bucket: Bucket): QuotaMoneyTotal {
    return { count: bucket.count, amount: bucket.amount.toFixed(2) };
  }
}
