import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { QuotaIdentityResolver, sha256 } from "@/modules/afiliaciones/quotas/Services/QuotaIdentityResolver";
import { syncQuotaMembershipCategory } from "@/modules/afiliaciones/quotas/Services/QuotaMembershipCategorySync";
import { resolveCardData, issueCard } from "@/modules/afiliaciones/carnet/Services/cardData";
import { selectPrincipalInstitutionalCode } from "@/modules/shared/Utils/institutionalCode";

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
  private readonly resolver = new QuotaIdentityResolver();

  constructor(deps: Deps = {}) {
    this.db = deps.db ?? prisma;
    this.syncCategory = deps.syncCategory ?? (syncQuotaMembershipCategory as unknown as NonNullable<Deps["syncCategory"]>);
    this.resolveEligibility = deps.resolveEligibility ?? ((personId, db) => resolveCardData(personId, db, { includePhoto: false }));
    this.issue = deps.issue ?? ((personId, db) => issueCard(personId, db));
  }

  /**
   * Alta local mínima cuando PAGO_MANUAL aún no tiene confirmación SIE: solo deja
   * la inscripción visible en Inscripciones (pendiente de verificación). La cuota,
   * cobertura y carnet se crean recién cuando SIE sincroniza correctamente.
   */
  async ensurePendingInscription(input: ApplyCoverageInput): Promise<void> {
    const line = input.services.find((service) => service.concept === "INSCRIPCION");
    if (!line) return;
    const existing = await this.db.associateQuota.findFirst({
      where: { personId: input.personId, concept: "INSCRIPCION", year: line.anno },
      select: { id: true },
    });
    if (existing) return;
    const coveredAt = input.coveredAt ?? new Date();
    await this.upsertObligation({ ...input, voucher: null }, line, coveredAt);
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
      const quotaRef = await this.upsertObligation(input, line, coveredAt);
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
          sourceKey: quotaRef?.sourceKey ?? null,
          quotaNumber: quotaRef?.quotaNumber ?? null,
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
   * Refleja la obligación cubierta en AssociateQuota. Si ya existe la obligación
   * por persona/concepto/año/moneda se actualiza; si no existe, se crea localmente
   * con la identidad sourceKey compatible con SIE para que el sync posterior la
   * actualice sin duplicarla. La inscripción debe existir aunque SIE falle.
   */
  private async upsertObligation(
    input: ApplyCoverageInput,
    line: CoverageServiceLine,
    coveredAt: Date,
  ): Promise<{ sourceKey: string | null; quotaNumber: number | null } | null> {
    const periodStart = toDate(line.fechaInicio);
    const periodEnd = toDate(line.fechaFin);
    const matches = await this.db.associateQuota.findMany({
      where: { personId: input.personId, concept: line.concept, year: line.anno },
      select: { id: true, currency: true, sourceKey: true, quotaNumber: true },
    });
    if (matches.length > 1) return null;
    if (matches.length === 1) {
      const target = matches[0];
      if (target.currency !== line.moneda) return null;
      await this.db.associateQuota.update({
        where: { id: target.id },
        data: this.obligationUpdateData(input, coveredAt, periodStart, periodEnd),
      });
      return { sourceKey: target.sourceKey, quotaNumber: target.quotaNumber };
    }
    return this.createLocalObligation(input, line, coveredAt, periodStart, periodEnd);
  }

  private obligationUpdateData(
    input: ApplyCoverageInput,
    coveredAt: Date,
    periodStart: Date | null,
    periodEnd: Date | null,
  ) {
    const hasVoucher = input.voucher != null;
    return {
      accountingStatus: hasVoucher ? ("EN_VOUCHER" as const) : ("PENDIENTE" as const),
      membershipType: input.membershipType,
      paidAt: coveredAt,
      ...(periodStart ? { periodStart } : {}),
      ...(periodEnd ? { periodEnd } : {}),
      ...(hasVoucher ? { voucherNumber: input.voucher, voucherGeneratedAt: coveredAt } : {}),
    };
  }

  private async createLocalObligation(
    input: ApplyCoverageInput,
    line: CoverageServiceLine,
    coveredAt: Date,
    periodStart: Date | null,
    periodEnd: Date | null,
  ): Promise<{ sourceKey: string; quotaNumber: number | null } | null> {
    const person = await this.db.person.findUnique({
      where: { id: input.personId },
      select: {
        associateCode: true,
        sieAssociateRecords: {
          select: {
            externalCode: true,
            linkStatus: true,
            sourceType: true,
            vigente: true,
            category: { select: { code: true, mappedAffiliateType: true } },
          },
        },
      },
    });
    if (!person) return null;
    const identity = this.resolver.resolvePerson({
      provider: "SIE",
      documentType: input.documentType,
      documentNumber: input.documentNumber,
    });
    const quotaNumber = line.concept === "CUOTA" ? 1 : null;
    const quotaIdentity = this.resolver.resolve({
      provider: "SIE",
      documentType: input.documentType,
      documentNumber: input.documentNumber,
      concept: line.concept,
      year: line.anno,
      quotaNumber,
    });
    const institutionalCode = selectPrincipalInstitutionalCode(person.sieAssociateRecords ?? []) ?? person.associateCode ?? null;
    const hasVoucher = input.voucher != null;
    const accountingStatus = hasVoucher ? ("EN_VOUCHER" as const) : ("PENDIENTE" as const);
    const paidDate = dateOnly(coveredAt);
    const sourcePayloadHash = sha256(JSON.stringify({
      provider: "AFILIACIONES",
      concept: line.concept,
      quotaNumber,
      year: line.anno,
      currency: line.moneda,
      amount: line.monto,
      accountingStatus,
      membershipType: input.membershipType,
      paidAt: paidDate,
      periodStart: dateOnly(periodStart),
      periodEnd: dateOnly(periodEnd),
    }));
    try {
      const created = await this.db.associateQuota.create({
        data: {
          personId: input.personId,
          institutionalCode,
          provider: "AFILIACIONES",
          documentType: identity.documentType,
          documentNumberHash: identity.documentNumberHash,
          sourceKey: quotaIdentity.sourceKey,
          sourcePayloadHash,
          concept: line.concept,
          quotaNumber,
          year: line.anno,
          currency: line.moneda,
          amount: new Prisma.Decimal(line.monto),
          accountingStatus,
          membershipType: input.membershipType,
          paidAt: toDate(paidDate),
          periodStart,
          periodEnd,
          receiptSerie: null,
          receiptNumber: null,
          voucherNumber: input.voucher,
          voucherGeneratedAt: hasVoucher ? coveredAt : null,
          financialStatus: "PENDIENTE",
          contractVersion: "local-v1",
          serviceReferences: { origin: "MANUAL_PAYMENT", paymentId: input.paymentId, voucher: input.voucher } as Prisma.InputJsonValue,
          isPresentInLastSuccessfulSync: hasVoucher,
          lastSeenAt: coveredAt,
        },
        select: { sourceKey: true, quotaNumber: true },
      });
      return created;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const raced = await this.db.associateQuota.findUnique({
          where: { sourceKey: quotaIdentity.sourceKey },
          select: { id: true, personId: true, currency: true, sourceKey: true, quotaNumber: true },
        });
        if (raced && raced.personId === input.personId && raced.currency === line.moneda) {
          await this.db.associateQuota.update({
            where: { id: raced.id },
            data: this.obligationUpdateData(input, coveredAt, periodStart, periodEnd),
          });
          return { sourceKey: raced.sourceKey, quotaNumber: raced.quotaNumber };
        }
      }
      throw error;
    }
  }
}
