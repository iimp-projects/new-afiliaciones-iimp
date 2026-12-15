import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { currentQuotaYear } from "./quotaPendingScope";
import { isQuotaFinanciallyInconsistent } from "./quotaExigibility";

export class QuotaAdvanceEligibilityError extends Error {
  public constructor(
    message: string,
    public readonly code: "ADVANCE_PAYMENT_BLOCKED" | "ADVANCE_PAYMENT_SEQUENCE_INVALID",
    public readonly status: 409,
    public readonly blocking: QuotaAdvanceClassification[],
  ) {
    super(message);
    this.name = "QuotaAdvanceEligibilityError";
  }
}

export type QuotaAdvanceReason =
  | "PAID"
  | "COVERED"
  | "HISTORICAL_BEFORE_2010"
  | "OVERDUE_FROM_2010"
  | "CURRENT_EXIGIBLE"
  | "FUTURE_NON_EXIGIBLE"
  | "PARTIALLY_PAID"
  | "ANULLED_OR_NON_EXIGIBLE"
  | "UNKNOWN_NON_EXIGIBLE";

export type QuotaAdvanceClassification = {
  quotaId: number;
  sourceKey: string;
  concept: "CUOTA" | "INSCRIPCION";
  year: number;
  quotaNumber: number | null;
  currency: string;
  amount: string;
  paidAmount: string | null;
  balanceAmount: string | null;
  accountingStatus: string;
  financialStatus: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  exigible: boolean;
  blockingForAdvance: boolean;
  reason: QuotaAdvanceReason;
};

export type QuotaAdvanceEligibilityResult = {
  personId: number;
  currentYear: number;
  checkedAt: Date;
  canPayAdvance: boolean;
  blockingDebts: QuotaAdvanceClassification[];
  classifications: QuotaAdvanceClassification[];
  payableQuotas: QuotaAdvanceClassification[];
};

type QuotaRow = {
  id: number;
  sourceKey: string;
  concept: "CUOTA" | "INSCRIPCION";
  quotaNumber: number | null;
  year: number;
  currency: string;
  amount: unknown;
  accountingStatus: string;
  financialStatus: string | null;
  paidAmount: unknown;
  balanceAmount: unknown;
  paidAt: Date | null;
  periodStart: Date | null;
  periodEnd: Date | null;
  financialDataQuality: unknown;
  isPresentInLastSuccessfulSync: boolean;
};

type CoverageRow = {
  sourceKey: string | null;
  concept: string;
  year: number;
  currency: string;
  quotaNumber: number | null;
};

type EligibilityDb = Pick<PrismaClient, "associateQuota" | "manualPaymentCoverage">;

export class QuotaAdvanceEligibilityService {
  public constructor(private readonly db: EligibilityDb = prisma) {}

  /**
   * Regla institucional confirmada:
   * - Vencidas anteriores a 2010 no bloquean pagos años.
   * - Vencidas/actuales desde 2010 con saldo exigible bloquean pagos anticipados
   *   salvo que formen parte de la selección a regularizar.
   * - Futuras no exigibles no bloquean ni se consideran deuda vencida.
   */
  public async evaluate(personId: number, options: { targetYears?: number[]; now?: Date } = {}): Promise<QuotaAdvanceEligibilityResult> {
    const now = options.now ?? new Date();
    const currentYear = currentQuotaYear(now);
    const targetYears = [...new Set((options.targetYears ?? []).filter((year) => Number.isInteger(year)))].sort((a, b) => a - b);
    const minTargetYear = targetYears[0] ?? currentYear + 1;

    const [quotas, coverages] = await Promise.all([
      this.db.associateQuota.findMany({
        where: { personId, isPresentInLastSuccessfulSync: true },
        orderBy: [{ year: "asc" }, { concept: "asc" }, { quotaNumber: "asc" }, { id: "asc" }],
        select: {
          id: true,
          sourceKey: true,
          concept: true,
          quotaNumber: true,
          year: true,
          currency: true,
          amount: true,
          accountingStatus: true,
          financialStatus: true,
          paidAmount: true,
          balanceAmount: true,
          paidAt: true,
          periodStart: true,
          periodEnd: true,
          financialDataQuality: true,
          isPresentInLastSuccessfulSync: true,
        },
      }) as unknown as Promise<QuotaRow[]>,
      this.db.manualPaymentCoverage.findMany({
        where: { personId, status: "ACTIVE" },
        select: { sourceKey: true, concept: true, year: true, currency: true, quotaNumber: true },
      }) as unknown as Promise<CoverageRow[]>,
    ]);

    const classifications = quotas.map((row) => this.classify(row, coverages, currentYear, targetYears, minTargetYear));
    const blockingDebts = classifications.filter((row) => row.blockingForAdvance);
    const payableQuotas = classifications.filter((row) => row.concept === "CUOTA" && row.exigible && !row.blockingForAdvance && (row.reason === "FUTURE_NON_EXIGIBLE" || row.reason === "CURRENT_EXIGIBLE" || row.reason === "PARTIALLY_PAID"));
    return {
      personId,
      currentYear,
      checkedAt: now,
      canPayAdvance: blockingDebts.length === 0,
      blockingDebts,
      classifications,
      payableQuotas,
    };
  }

  public async assertCanPay(personId: number, targetYears: number[], now?: Date): Promise<QuotaAdvanceEligibilityResult> {
    const result = await this.evaluate(personId, { targetYears, now });
    if (!result.canPayAdvance) {
      const years = [...new Set(result.blockingDebts.map((item) => item.year))].sort((a, b) => a - b).join(", ");
      throw new QuotaAdvanceEligibilityError(
        `Existen obligaciones vencidas desde 2010 pendientes de regularizar (${years}). Regularícelas antes de realizar pagos años.`,
        "ADVANCE_PAYMENT_BLOCKED",
        409,
        result.blockingDebts,
      );
    }
    this.assertContiguousSelection(result, targetYears);
    return result;
  }

  /**
   * ADVANCE-QUOTAS-PAYMENT-INTEGRATION-03: no habilitar pagos no consecutivos
   * ni saltos de anualidades mientras no exista regla institucional definida.
   * La selección debe iniciar en la obligación pendiente más antigua (>=2010)
   * y avanzar año a año sin huecos.
   */
  private assertContiguousSelection(result: QuotaAdvanceEligibilityResult, targetYears: number[]): void {
    const selected = [...new Set(targetYears.filter((year) => Number.isInteger(year)))].sort((a, b) => a - b);
    if (selected.length === 0) return;
    const pendingYears = [...new Set(result.classifications
      .filter((item) => item.concept === "CUOTA" && item.exigible && item.year >= 2010)
      .map((item) => item.year))]
      .sort((a, b) => a - b);
    if (pendingYears.length === 0) return;
    if (selected[0] !== pendingYears[0]) {
      throw new QuotaAdvanceEligibilityError(
        `Debe seleccionar primero la obligación pendiente más antigua (${pendingYears[0]}) y no saltar anualidades.`,
        "ADVANCE_PAYMENT_SEQUENCE_INVALID",
        409,
        result.classifications.filter((item) => item.year === pendingYears[0]),
      );
    }
    const hasGap = selected.some((year, index) => index > 0 && year !== selected[index - 1] + 1);
    if (hasGap) {
      throw new QuotaAdvanceEligibilityError(
        "No están habilitados los pagos de anualidades no consecutivas sin una regla institucional definida.",
        "ADVANCE_PAYMENT_SEQUENCE_INVALID",
        409,
        [],
      );
    }
    const isPrefix = selected.every((year, index) => pendingYears[index] === year);
    if (!isPrefix) {
      throw new QuotaAdvanceEligibilityError(
        "La selección de cuotas debe continuar la secuencia de obligaciones pendientes sin omitir años.",
        "ADVANCE_PAYMENT_SEQUENCE_INVALID",
        409,
        [],
      );
    }
    const paidYears = result.classifications
      .filter((item) => item.concept === "CUOTA" && item.year >= 2000 && (item.reason === "PAID" || item.reason === "COVERED"))
      .map((item) => item.year);
    const latestPaidYear = paidYears.length > 0 ? Math.max(...paidYears) : null;
    if (latestPaidYear != null && selected.every((year) => year > result.currentYear) && selected[0] !== latestPaidYear + 1) {
      throw new QuotaAdvanceEligibilityError(
        `No están habilitados los pagos de anualidades no consecutivas al último ejercicio pagado (${latestPaidYear}); se esperaba la anualidad ${latestPaidYear + 1}.`,
        "ADVANCE_PAYMENT_SEQUENCE_INVALID",
        409,
        [],
      );
    }
  }

  private classify(
    row: QuotaRow,
    coverages: CoverageRow[],
    currentYear: number,
    targetYears: number[],
    minTargetYear: number,
  ): QuotaAdvanceClassification {
    const paidAmount = decimalString(row.paidAmount);
    const balanceAmount = decimalString(row.balanceAmount);
    const covered = coversRow(row, coverages);
    const financialStatus = (row.financialStatus ?? "").trim().toUpperCase() || null;
    const accountingStatus = row.accountingStatus;
    const inconsistent = isQuotaFinanciallyInconsistent({
      concept: row.concept,
      accountingStatus,
      financialStatus: row.financialStatus,
      financialDataQuality: row.financialDataQuality,
    });
    const anulled = financialStatus === "ANULADA" || financialStatus === "EXONERADA";
    const unknown = financialStatus === "DESCONOCIDA" || inconsistent;
    const paid = financialStatus === "PAGADA" || (accountingStatus === "FACTURADO" && row.paidAt != null && !(Number(balanceAmount ?? 0) > 0));
    const partial = financialStatus === "PARCIAL" || (paidAmount != null && Number(paidAmount) > 0 && Number(balanceAmount ?? row.amount ?? 0) > 0 && !paid);
    const balance = Number(balanceAmount ?? row.amount ?? 0);
    const exigible = row.concept === "CUOTA"
      && !covered
      && !paid
      && !anulled
      && !unknown
      && accountingStatus !== "EN_VOUCHER"
      && balance > 0;

    let reason: QuotaAdvanceReason;
    if (covered) reason = "COVERED";
    else if (paid) reason = "PAID";
    else if (anulled) reason = "ANULLED_OR_NON_EXIGIBLE";
    else if (unknown) reason = "UNKNOWN_NON_EXIGIBLE";
    else if (row.year < 2010) reason = "HISTORICAL_BEFORE_2010";
    else if (partial) reason = "PARTIALLY_PAID";
    else if (row.year > currentYear) reason = "FUTURE_NON_EXIGIBLE";
    else if (row.year < currentYear) reason = "OVERDUE_FROM_2010";
    else reason = "CURRENT_EXIGIBLE";

    const selected = targetYears.includes(row.year);
    const blockingForAdvance = row.concept === "CUOTA"
      && exigible
      && row.year >= 2010
      && row.year <= currentYear
      && !selected
      && (row.year < currentYear || row.year < minTargetYear);

    return {
      quotaId: row.id,
      sourceKey: row.sourceKey,
      concept: row.concept,
      year: row.year,
      quotaNumber: row.quotaNumber,
      currency: row.currency,
      amount: numberString(row.amount),
      paidAmount,
      balanceAmount,
      accountingStatus,
      financialStatus,
      periodStart: isoDate(row.periodStart),
      periodEnd: isoDate(row.periodEnd),
      exigible,
      blockingForAdvance,
      reason,
    };
  }
}

function isoDate(value: Date | null | undefined): string | null {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) return null;
  return value.toISOString().slice(0, 10);
}

function coversRow(row: QuotaRow, coverages: CoverageRow[]): boolean {
  return coverages.some((coverage) => {
    if (coverage.concept !== row.concept || coverage.year !== row.year || coverage.currency !== row.currency) return false;
    if (coverage.sourceKey) return coverage.sourceKey === row.sourceKey;
    if (coverage.quotaNumber != null) return coverage.quotaNumber === row.quotaNumber;
    return true;
  });
}

function numberString(value: unknown): string {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number.toFixed(2) : "0.00";
}

function decimalString(value: unknown): string | null {
  if (value == null) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number.toFixed(2) : null;
}
