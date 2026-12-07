import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { sha256 } from "@/modules/afiliaciones/quotas/Services/QuotaIdentityResolver";
import { syncQuotaMembershipCategory } from "@/modules/afiliaciones/quotas/Services/QuotaMembershipCategorySync";
import { resolveCardData, issueCard } from "@/modules/afiliaciones/carnet/Services/cardData";

export type CoverageServiceLine = {
  concept: "INSCRIPCION" | "CUOTA";
  anno: number;
  monto: number;
  moneda: string;
  fechaInicio?: string | null;
  fechaFin?: string | null;
};

export type ApplyCoverageInput = {
  personId: number;
  documentType: string;
  documentNumber: string;
  paymentId: number;
  voucher: number | null;
  membershipType: string;
  services: CoverageServiceLine[];
  coveredAt?: Date;
};

export type ApplyCoverageResult = {
  applied: number;
  skipped: number;
  ambiguous: number;
  cardEligible: boolean;
  cardCreated: boolean;
};

type Deps = {
  db?: PrismaClient;
  syncCategory?: (client: Prisma.TransactionClient, input: { personId: number; quotas: Array<{ concept: "CUOTA"; membershipType: string; paidAt: string | null; periodStart: string | null; periodEnd: string | null }>; syncedAt: Date }) => Promise<unknown>;
  resolveEligibility?: (personId: number, db: PrismaClient) => Promise<{ eligible: boolean }>;
  issue?: (personId: number, db: PrismaClient) => Promise<{ created: boolean }>;
};

function dateOnly(value: Date | null | undefined): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

function toDate(value: string | null | undefined): Date | null {
  return value ? new Date(`${value.slice(0, 10)}T00:00:00.000Z`) : null;
}

/**
 * Aplica cobertura financiera local por obligación respaldada por un pago manual
 * (PAGO_MANUAL) confirmado con voucher. Idempotente por `coverageKey`
 * (identidad documental + concepto + año + moneda). No duplica cuotas ni
 * modifica el estado contable SIE (EnVoucher/Facturado).
 */
export class ManualPaymentCoverageService {
  private readonly db: PrismaClient;
  private readonly syncCategory: NonNullable<Deps["syncCategory"]>;
  private readonly resolveEligibility: NonNullable<Deps["resolveEligibility"]>;
  private readonly issue: NonNullable<Deps["issue"]>;

  constructor(deps: Deps = {}) {
    this.db = deps.db ?? prisma;
    this.syncCategory = deps.syncCategory ?? (syncQuotaMembershipCategory as unknown as NonNullable<Deps["syncCategory"]>);
    this.resolveEligibility = deps.resolveEligibility ?? ((personId, db) => resolveCardData(personId, db, { includePhoto: false }));
    this.issue = deps.issue ?? ((personId, db) => issueCard(personId, db));
  }

  async apply(input: ApplyCoverageInput): Promise<ApplyCoverageResult> {
    const personHash = sha256(`${input.documentType.trim().toUpperCase()}|${input.documentNumber.trim().toUpperCase()}`);
    const coveredAt = input.coveredAt ?? new Date();
    let applied = 0;
    let skipped = 0;
    let ambiguous = 0;

    for (const line of input.services) {
      // Identidad exacta de la obligación local cuando es unívoca.
      const quotaModel = (this.db as unknown as { associateQuota?: { findMany?: (args: unknown) => Promise<Array<{ sourceKey: string; quotaNumber: number | null }>> } }).associateQuota;
      const matches = quotaModel?.findMany
        ? await quotaModel.findMany({ where: { personId: input.personId, concept: line.concept, year: line.anno, currency: line.moneda }, select: { sourceKey: true, quotaNumber: true } })
        : [];
      if (matches.length > 1) {
        // Obligación ambigua: no aplicar cobertura por aproximación.
        ambiguous += 1;
        continue;
      }
      const exact = matches.length === 1 ? matches[0] : null;
      await this.upsertObligation(input, line, coveredAt, personHash);
      // Idempotencia por identidad de obligación (persona+concepto+año+moneda),
      // independiente de si la cuota local ya existe (sourceKey) o no.
      const coverageKey = sha256(`${personHash}|${line.concept}|${line.anno}|${line.moneda}`);
      const existing = await this.db.manualPaymentCoverage.findFirst({
        where: { personId: input.personId, concept: line.concept, year: line.anno, currency: line.moneda },
        select: { id: true },
      });
      if (existing) { skipped += 1; continue; }
      await this.db.manualPaymentCoverage.create({
        data: {
          coverageKey,
          personId: input.personId,
          paymentId: input.paymentId,
          voucher: input.voucher,
          concept: line.concept,
          year: line.anno,
          currency: line.moneda,
          amount: new Prisma.Decimal(line.monto),
          membershipType: input.membershipType,
          sourceKey: exact?.sourceKey ?? null,
          quotaNumber: exact?.quotaNumber ?? null,
          periodStart: toDate(line.fechaInicio),
          periodEnd: toDate(line.fechaFin),
          status: "ACTIVE",
          coveredAt,
        },
      });
      applied += 1;
    }

    const coverages = await this.db.manualPaymentCoverage.findMany({
      where: { personId: input.personId, status: "ACTIVE" },
      select: { concept: true, membershipType: true, periodStart: true, periodEnd: true, coveredAt: true },
    });
    const categoryQuotas = coverages
      .filter((row) => row.concept === "CUOTA")
      .map((row) => ({
        concept: "CUOTA" as const,
        membershipType: row.membershipType,
        paidAt: dateOnly(row.coveredAt),
        periodStart: dateOnly(row.periodStart),
        periodEnd: dateOnly(row.periodEnd),
      }));
    if (categoryQuotas.length > 0) {
      await this.syncCategory(this.db as unknown as Prisma.TransactionClient, { personId: input.personId, quotas: categoryQuotas, syncedAt: coveredAt });
    }

    const eligibility = await this.resolveEligibility(input.personId, this.db);
    let cardCreated = false;
    if (eligibility.eligible) {
      const issued = await this.issue(input.personId, this.db);
      cardCreated = issued.created;
    }
    return { applied, skipped, ambiguous, cardEligible: eligibility.eligible, cardCreated };
  }

  /**
   * Refleja la obligación cubierta en AssociateQuota (EnVoucher + periodo real),
   * sin duplicar: si ya existe la obligación por persona/concepto/año/moneda se
   * actualiza, no se crea otra.
   */
  private async upsertObligation(input: ApplyCoverageInput, line: CoverageServiceLine, coveredAt: Date, personHash: string): Promise<void> {
    void personHash;
    const periodStart = toDate(line.fechaInicio);
    const periodEnd = toDate(line.fechaFin);
    // Solo se toca la obligación si existe y es única para (persona, concepto, año).
    // Nunca se crea una fila nueva desde aquí: la cuota la administra el sync SIE
    // (identidad sourceKey propia), evitando duplicados en sincronizaciones futuras.
    // Si hay ambigüedad (varias obligaciones del mismo año) no se modifica ninguna.
    const matches = await this.db.associateQuota.findMany({
      where: { personId: input.personId, concept: line.concept, year: line.anno },
      select: { id: true, currency: true },
    });
    if (matches.length !== 1) return;
    const target = matches[0];
    if (target.currency !== line.moneda) return;
    await this.db.associateQuota.update({
      where: { id: target.id },
      data: {
        accountingStatus: "EN_VOUCHER",
        membershipType: input.membershipType,
        paidAt: coveredAt,
        ...(periodStart ? { periodStart } : {}),
        ...(periodEnd ? { periodEnd } : {}),
        voucherNumber: input.voucher,
        voucherGeneratedAt: coveredAt,
      },
    });
  }
}
