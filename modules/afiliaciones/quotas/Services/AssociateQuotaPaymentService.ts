import {
  BillingDocumentType,
  BillingReceiptType,
  BillingVerificationSource,
  BillingVerificationStatus,
  Currency,
  PaymentGateway,
  PaymentMethod,
  PaymentStatus,
  Prisma,
  type PrismaClient,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { billingDataSchema } from "@/modules/afiliaciones/payments/DTOs/billing.schema";
import { buildManualPaymentBillingFromInput } from "@/modules/afiliaciones/payments/Services/ManualPaymentRegistrationService";
import { ManualPaymentCoverageService, type CoverageServiceLine } from "@/modules/afiliaciones/payments/Services/ManualPaymentCoverageService";
import {
  FinancialObligationReservationService,
  ReservationUnavailableError,
  type ReservationPort,
} from "@/modules/afiliaciones/payments/Reservations/FinancialObligationReservationService";
import { isAdvanceQuotasSimulationEnabled } from "../Config/QuotaAdvanceConfig";
import {
  QuotaAdvanceEligibilityError,
  QuotaAdvanceEligibilityService,
  type QuotaAdvanceClassification,
} from "./QuotaAdvanceEligibilityService";
import {
  SieQuotaPaymentAdapter,
  type QuotaInstitutionalPortInput,
  type SieQuotaPaymentBillingData,
  type SieQuotaPaymentPersonData,
} from "./SieQuotaPaymentAdapter";

export type AssociateQuotaPaymentOutcome = "COMPLETED" | "PENDING_RECOVERY";

export type QuotaVoucherIssuance = {
  voucher: number | null;
  mode: "SIMULATED_LOCAL" | "SIE";
  reference: string;
};

export type QuotaPaymentNotification = {
  notify(input: {
    paymentId: number;
    personId: number;
    voucher: number | null;
    voucherMode: string | null;
    totalAmount: string;
    currency: string;
    years: number[];
  }): Promise<void>;
};

export type QuotaVoucherIssuer = (input: QuotaInstitutionalPortInput) => Promise<QuotaVoucherIssuance>;

export type ManualQuotaPaymentInput = {
  personId: number;
  actorUserId: number;
  idempotencyKey: string;
  quotaIds: number[];
  method: PaymentMethod;
  paidAt: Date;
  reference?: string | null;
  comment?: string | null;
  billing?: unknown;
  correlationId?: string;
};

export type ManualQuotaPaymentResult = {
  outcome: AssociateQuotaPaymentOutcome;
  paymentId: number;
  idempotent: boolean;
  personId: number;
  totalAmount: string;
  currency: string;
  voucher: number | null;
  voucherMode: string | null;
  lines: Array<{
    quotaId: number | null;
    sourceKey: string;
    year: number;
    concept: "CUOTA";
    quotaNumber: number | null;
    amount: string;
    currency: string;
    status: string;
    periodStart: string | null;
    periodEnd: string | null;
  }>;
  membershipEnd: string | null;
  recoveryError?: string | null;
  message: string;
};

export class QuotaAdvancePaymentError extends Error {
  public constructor(
    message: string,
    public readonly code: string,
    public readonly status: number,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "QuotaAdvancePaymentError";
  }
}

const ALLOWED_MANUAL_METHODS: PaymentMethod[] = [PaymentMethod.BANK_TRANSFER, PaymentMethod.CASH, PaymentMethod.UNKNOWN];

type Db = PrismaClient;

const paymentInclude = {
  quotaDetails: true,
  billing: true,
  person: {
    select: {
      id: true,
      documentType: true,
      documentNumber: true,
      firstName: true,
      paternalLastName: true,
      maternalLastName: true,
      gender: true,
      addresses: { orderBy: [{ isPrimary: "desc" }, { id: "desc" }], take: 1, select: { street: true } },
      contacts: { orderBy: [{ isPrimary: "desc" }, { id: "desc" }], take: 1, select: { phoneNumber: true, email: true } },
      sieAssociateRecords: { where: { provider: { in: ["SIE", "AFILIACIONES"] } }, orderBy: { id: "asc" }, take: 1, select: { sourceType: true, externalCode: true } },
    },
  },
} satisfies Prisma.PaymentInclude;

type PaymentWithDetails = Prisma.PaymentGetPayload<{ include: typeof paymentInclude }>;

export class AssociateQuotaPaymentService {
  private readonly eligibility: QuotaAdvanceEligibilityService;
  private readonly coverage: Pick<ManualPaymentCoverageService, "apply">;
  private readonly reservations: ReservationPort;
  private readonly voucherIssuer: QuotaVoucherIssuer;
  private readonly notification: QuotaPaymentNotification;

  public constructor(dependencies: {
    db?: Db;
    eligibility?: QuotaAdvanceEligibilityService;
    coverage?: Pick<ManualPaymentCoverageService, "apply">;
    reservations?: ReservationPort;
    voucherIssuer?: QuotaVoucherIssuer;
    notification?: QuotaPaymentNotification;
  } = {}) {
    this.db = dependencies.db ?? prisma;
    this.eligibility = dependencies.eligibility ?? new QuotaAdvanceEligibilityService(this.db);
    this.coverage = dependencies.coverage ?? new ManualPaymentCoverageService({ db: this.db });
    this.reservations = dependencies.reservations ?? new FinancialObligationReservationService();
    this.voucherIssuer = dependencies.voucherIssuer ?? defaultVoucherIssuer;
    this.notification = dependencies.notification ?? { notify: async () => undefined };
  }

  private readonly db: Db;

  /** Vista previa de cuotas y elegibilidad para pago directo de asociado existente. */
  public async preview(personId: number, options: { now?: Date } = {}) {
    const person = await this.requirePerson(personId);
    const eligibility = await this.eligibility.evaluate(personId, { now: options.now });
    const quotas = eligibility.classifications.filter((item) => item.concept === "CUOTA" && item.exigible);
    const payable = quotas.filter((item) => item.accountingStatus === "PENDIENTE" && item.financialStatus !== "PAGADA");
    const currencies = [...new Set(payable.map((item) => item.currency))];
    return {
      identity: person,
      currentYear: eligibility.currentYear,
      canPayAdvance: eligibility.canPayAdvance,
      blockingDebts: eligibility.blockingDebts,
      payableQuotas: payable,
      classifications: eligibility.classifications,
      currencies,
      totalsByCurrency: currencies.map((currency) => ({
        currency,
        amount: payable.filter((item) => item.currency === currency).reduce((sum, item) => sum + Number(item.amount), 0).toFixed(2),
      })),
      membershipEnd: await this.confirmedMembershipEnd(personId),
    };
  }

  /** Registra un pago manual consolidado de una o varias cuotas precreadas. */
  public async registerManual(input: ManualQuotaPaymentInput): Promise<ManualQuotaPaymentResult> {
    validateManualInput(input);
    const existing = await this.db.payment.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      include: paymentInclude,
    });
    if (existing) {
      if (existing.personId !== input.personId) throw new QuotaAdvancePaymentError("La clave de idempotencia pertenece a otro asociado.", "IDEMPOTENCY_CONFLICT", 409);
      return this.recoverExisting(existing, input.correlationId ?? input.idempotencyKey);
    }

    const person = await this.db.person.findUnique({
      where: { id: input.personId },
      select: {
        id: true,
        documentType: true,
        documentNumber: true,
        firstName: true,
        paternalLastName: true,
        maternalLastName: true,
        gender: true,
        addresses: { orderBy: [{ isPrimary: "desc" }, { id: "desc" }], take: 1, select: { street: true, countryId: true } },
        contacts: { orderBy: [{ isPrimary: "desc" }, { id: "desc" }], take: 1, select: { email: true, phoneNumber: true } },
        sieAssociateRecords: { where: { provider: { in: ["SIE", "AFILIACIONES"] } }, orderBy: { id: "asc" }, take: 1, select: { sourceType: true, externalCode: true } },
      },
    });
    if (!person) throw new QuotaAdvancePaymentError("El asociado no existe.", "PERSON_NOT_FOUND", 404);

    const quotaIds = [...new Set(input.quotaIds)];
    const quotas = await this.db.associateQuota.findMany({
      where: { id: { in: quotaIds }, personId: input.personId, isPresentInLastSuccessfulSync: true },
      orderBy: [{ year: "asc" }, { id: "asc" }],
    });
    if (quotas.length !== quotaIds.length) throw new QuotaAdvancePaymentError("Una o más cuotas no existen para el asociado.", "QUOTA_NOT_FOUND", 404);
    const invalid = quotas.find((quota) => quota.concept !== "CUOTA" || quota.accountingStatus === "FACTURADO" || quota.accountingStatus === "EN_VOUCHER" || quota.financialStatus === "PAGADA" || quota.financialStatus === "ANULADA" || quota.financialStatus === "EXONERADA" || quota.financialStatus === "DESCONOCIDA");
    if (invalid) throw new QuotaAdvancePaymentError(`La cuota ${invalid.year} no está pendiente de pago o no es exigible.`, "QUOTA_NOT_PAYABLE", 409);
    const partial = quotas.find((quota) => quota.financialStatus === "PARCIAL" || (quota.paidAmount != null && Number(quota.paidAmount) > 0 && Number(quota.balanceAmount ?? quota.amount) > 0));
    if (partial) throw new QuotaAdvancePaymentError(`La cuota ${partial.year} tiene un pago parcial; su tratamiento no está habilitado hasta definición institucional.`, "PARTIAL_PAYMENT_NOT_SUPPORTED", 409);

    const currencies = new Set(quotas.map((quota) => quota.currency));
    if (currencies.size !== 1) throw new QuotaAdvancePaymentError("No se pueden consolidar cuotas de distintas monedas en un mismo pago.", "CURRENCY_MISMATCH", 409);
    const currency = quotas[0].currency;
    const paymentCurrency = currency === "US$" ? Currency.USD : Currency.PEN;
    const totalMinor = quotas.reduce((sum, quota) => sum + Math.round(Number(quota.amount) * 100), 0);
    if (totalMinor <= 0) throw new QuotaAdvancePaymentError("La selección no tiene importe por cobrar.", "INVALID_INPUT", 400);

    let eligibility: Awaited<ReturnType<QuotaAdvanceEligibilityService["assertCanPay"]>>;
    try {
      eligibility = await this.eligibility.assertCanPay(input.personId, quotas.map((quota) => quota.year));
    } catch (error) {
      if (error instanceof QuotaAdvanceEligibilityError) throw new QuotaAdvancePaymentError(error.message, error.code, error.status, { blockingDebts: error.blocking });
      throw error;
    }
    void eligibility;

    const billing = resolveDirectBilling(person, input.billing);
    const reference = input.reference?.trim() || null;
    if (reference) {
      const duplicate = await this.db.payment.findFirst({ where: { gateway: PaymentGateway.BANK_TRANSFER, transactionId: reference }, select: { id: true } });
      if (duplicate) throw new QuotaAdvancePaymentError("La referencia de pago ya fue registrada.", "DUPLICATE_REFERENCE", 409);
    }

    let reservation: Awaited<ReturnType<ReservationPort["reserve"]>>;
    try {
      reservation = await this.reservations.reserve({
        documentType: person.documentType,
        documentNumber: person.documentNumber,
        personId: person.id,
        obligations: quotas.map((quota) => ({ concept: "CUOTA" as const, year: quota.year, currency: quota.currency })),
        kind: "MANUAL_PAYMENT",
        ownerType: "PAYMENT",
        ownerRef: input.idempotencyKey,
      });
    } catch (error) {
      if (error instanceof ReservationUnavailableError) throw new QuotaAdvancePaymentError("No se pudo verificar la disponibilidad de las cuotas.", "RESERVATION_UNAVAILABLE", 503);
      throw error;
    }
    if (!reservation.ok) {
      throw new QuotaAdvancePaymentError("Una cuota seleccionada ya está reservada por otro pago o voucher en curso.", "OBLIGATION_RESERVED", 409);
    }

    const operationNumber = `MQP-${input.idempotencyKey}`.slice(0, 40);
    let payment: PaymentWithDetails;
    try {
      payment = await this.db.$transaction(async (tx) => {
        const created = await tx.payment.create({
          data: {
            applicationId: null,
            personId: person.id,
            idempotencyKey: input.idempotencyKey,
            gateway: PaymentGateway.BANK_TRANSFER,
            transactionId: reference,
            totalAmount: new Prisma.Decimal((totalMinor / 100).toFixed(2)),
            registrationAmount: new Prisma.Decimal(0),
            membershipFeeAmount: new Prisma.Decimal((totalMinor / 100).toFixed(2)),
            currency: paymentCurrency,
            status: PaymentStatus.PAID,
            paymentDate: input.paidAt,
            gatewayTransactionDate: input.paidAt,
            paymentChannel: "MANUAL_QUOTA",
            paymentMethod: input.method,
            gatewayPayload: {
              manualQuotaPayment: true,
              operationNumber,
              idempotencyKey: input.idempotencyKey,
              registeredBy: input.actorUserId,
              method: input.method,
              reference,
              comment: input.comment ?? null,
              paidAt: input.paidAt.toISOString(),
              quotaYears: quotas.map((quota) => quota.year),
              voucherStatus: "PENDING",
            },
            billing: { create: stripBillingPaymentId(billing) },
            quotaDetails: {
              create: quotas.map((quota) => ({
                quotaId: quota.id,
                sourceKey: quota.sourceKey,
                concept: quota.concept,
                quotaNumber: quota.quotaNumber,
                year: quota.year,
                currency: quota.currency,
                amount: quota.amount,
                membershipType: quota.membershipType,
                periodStart: quota.periodStart,
                periodEnd: quota.periodEnd,
                status: "PENDING",
              })),
            },
          },
          include: paymentInclude,
        });
        await tx.auditLog.create({
          data: {
            traceId: input.correlationId ?? input.idempotencyKey,
            userId: input.actorUserId,
            action: "ADVANCE_QUOTA_MANUAL_PAYMENT_REGISTERED",
            entity: "Payment",
            entityId: String(created.id),
            newValues: {
              personId: person.id,
              applicationId: null,
              idempotencyKey: input.idempotencyKey,
              method: input.method,
              reference,
              totalAmount: (totalMinor / 100).toFixed(2),
              currency,
              years: quotas.map((quota) => quota.year),
              quotaIds: quotas.map((quota) => quota.id),
            },
          },
        });
        return created;
      });
    } catch (error) {
      await this.reservations.release("PAYMENT", input.idempotencyKey);
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const raced = await this.db.payment.findUnique({ where: { idempotencyKey: input.idempotencyKey }, include: paymentInclude });
        if (raced) return this.recoverExisting(raced, input.correlationId ?? input.idempotencyKey);
      }
      throw error;
    }

    return this.completePayment(payment, input.correlationId ?? input.idempotencyKey);
  }

  /** Recupera un pago ya registrado sin crear un nuevo Payment ni cobrar nuevamente. */
  public async recover(idempotencyKey: string, correlationId = idempotencyKey): Promise<ManualQuotaPaymentResult> {
    const existing = await this.db.payment.findUnique({
      where: { idempotencyKey },
      include: paymentInclude,
    });
    if (!existing) throw new QuotaAdvancePaymentError("No existe un pago para la clave de idempotencia indicada.", "PAYMENT_NOT_FOUND", 404);
    if (existing.paymentChannel !== "MANUAL_QUOTA") throw new QuotaAdvancePaymentError("El pago no corresponde a cuotas anticipadas.", "INVALID_PAYMENT", 409);
    return this.recoverExisting(existing, correlationId);
  }

  private async recoverExisting(payment: PaymentWithDetails, correlationId: string): Promise<ManualQuotaPaymentResult> {
    if (payment.status !== PaymentStatus.PAID) throw new QuotaAdvancePaymentError("El pago no está aprobado.", "PAYMENT_NOT_PAID", 409);
    if (payment.quotaDetails.every((detail) => detail.status === "COVERED")) {
      return this.toResult(payment, "COMPLETED", true, null);
    }
    return this.completePayment(payment, correlationId);
  }

  private async completePayment(payment: PaymentWithDetails, correlationId: string): Promise<ManualQuotaPaymentResult> {
    const person = payment.person;
    if (!person) throw new QuotaAdvancePaymentError("El pago no tiene asociado vinculado.", "PERSON_NOT_FOUND", 409);
    const payload = asRecord(payment.gatewayPayload);
    const existingVoucher = payment.quotaDetails.find((detail) => detail.voucher != null)?.voucher ?? null;
    const voucherMode = typeof payload.voucherMode === "string" ? payload.voucherMode : null;
    const operationNumber = typeof payload.operationNumber === "string" ? payload.operationNumber : `MQP-${payment.id}`;

    let voucher = existingVoucher;
    let mode = voucherMode;
    try {
      if (voucher == null) {
        const issued = await this.voucherIssuer({
          paymentId: payment.id,
          personId: person.id,
          operationNumber,
          totalAmount: payment.totalAmount.toFixed(2),
          currency: payment.currency === "USD" ? "US$" : "S/",
          lines: payment.quotaDetails.map((detail) => ({ year: detail.year, concept: "CUOTA" as const, currency: detail.currency, amount: detail.amount.toFixed(2) })),
          person: toInstitutionalPerson(person),
          billing: toInstitutionalBilling(payment.billing),
          paidAt: payment.paymentDate ?? new Date(),
          paymentMethod: payment.paymentMethod,
          paymentBrand: payment.paymentBrand,
          reference: payment.transactionId,
        });
        voucher = issued.voucher;
        mode = issued.mode;
      }

      const services: CoverageServiceLine[] = payment.quotaDetails.map((detail) => ({
        concept: "CUOTA",
        anno: detail.year,
        monto: Number(detail.amount),
        moneda: detail.currency,
        fechaInicio: detail.periodStart ? detail.periodStart.toISOString().slice(0, 10) : null,
        fechaFin: detail.periodEnd ? detail.periodEnd.toISOString().slice(0, 10) : null,
      }));
      await this.coverage.apply({
        personId: person.id,
        documentType: person.documentType,
        documentNumber: person.documentNumber,
        paymentId: payment.id,
        voucher,
        membershipType: mapMembershipType(payment.quotaDetails[0]?.membershipType ?? "A"),
        services,
        coveredAt: payment.paymentDate ?? new Date(),
      });

      const coveredAt = payment.paymentDate ?? new Date();
      await this.db.$transaction(async (tx) => {
        await tx.paymentQuotaDetail.updateMany({
          where: { paymentId: payment.id },
          data: { status: "COVERED", voucher, coveredAt },
        });
        await tx.payment.update({
          where: { id: payment.id },
          data: {
            gatewayPayload: {
              ...payload,
              voucherStatus: "GENERATED",
              voucher,
              voucherMode: mode,
              recoveryError: null,
              coveredAt: coveredAt.toISOString(),
            },
          },
        });
        await tx.auditLog.create({
          data: {
            traceId: correlationId,
            userId: null,
            action: "ADVANCE_QUOTA_MANUAL_PAYMENT_COVERED",
            entity: "Payment",
            entityId: String(payment.id),
            newValues: {
              personId: person.id,
              voucher,
              voucherMode: mode,
              years: payment.quotaDetails.map((detail) => detail.year),
              totalAmount: payment.totalAmount.toFixed(2),
            },
          },
        });
      });
      await this.reservations.markConfirmed("PAYMENT", payment.idempotencyKey ?? String(payment.id));
      const refreshed = await this.db.payment.findUniqueOrThrow({
        where: { id: payment.id },
        include: paymentInclude,
      });
      await this.notification.notify({
        paymentId: payment.id,
        personId: person.id,
        voucher,
        voucherMode: mode,
        totalAmount: payment.totalAmount.toFixed(2),
        currency: payment.currency === "USD" ? "US$" : "S/",
        years: payment.quotaDetails.map((detail) => detail.year),
      }).catch(() => undefined);
      return this.toResult(refreshed, "COMPLETED", false, null);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Error posterior al registro del pago.";
      await this.reservations.markUncertain("PAYMENT", payment.idempotencyKey ?? String(payment.id));
      await this.db.payment.update({
        where: { id: payment.id },
        data: {
          gatewayPayload: {
            ...payload,
            voucherStatus: voucher == null ? "PENDING" : "ISSUED_PENDING_COVERAGE",
            voucher,
            voucherMode: mode,
            recoveryError: message.slice(0, 500),
          },
        },
      }).catch(() => undefined);
      await this.db.auditLog.create({
        data: {
          traceId: correlationId,
          userId: null,
          action: "ADVANCE_QUOTA_MANUAL_PAYMENT_RECOVERY_PENDING",
          entity: "Payment",
          entityId: String(payment.id),
          newValues: { personId: person.id, error: message.slice(0, 500), voucher },
        },
      }).catch(() => undefined);
      const refreshed = await this.db.payment.findUniqueOrThrow({
        where: { id: payment.id },
        include: paymentInclude,
      });
      return this.toResult(refreshed, "PENDING_RECOVERY", false, message);
    }
  }

  private async toResult(payment: PaymentWithDetails, outcome: AssociateQuotaPaymentOutcome, idempotent: boolean, recoveryError: string | null): Promise<ManualQuotaPaymentResult> {
    const payload = asRecord(payment.gatewayPayload);
    return {
      outcome,
      paymentId: payment.id,
      idempotent,
      personId: payment.personId ?? payment.person?.id ?? 0,
      totalAmount: payment.totalAmount.toFixed(2),
      currency: payment.currency === "USD" ? "US$" : "S/",
      voucher: typeof payload.voucher === "number" ? payload.voucher : payment.quotaDetails.find((detail) => detail.voucher != null)?.voucher ?? null,
      voucherMode: typeof payload.voucherMode === "string" ? payload.voucherMode : null,
      lines: payment.quotaDetails.map((detail) => ({
        quotaId: detail.quotaId,
        sourceKey: detail.sourceKey,
        year: detail.year,
        concept: "CUOTA" as const,
        quotaNumber: detail.quotaNumber,
        amount: detail.amount.toFixed(2),
        currency: detail.currency,
        status: detail.status,
        periodStart: detail.periodStart ? detail.periodStart.toISOString().slice(0, 10) : null,
        periodEnd: detail.periodEnd ? detail.periodEnd.toISOString().slice(0, 10) : null,
      })),
      membershipEnd: await this.confirmedMembershipEnd(payment.personId ?? 0),
      recoveryError,
      message: outcome === "COMPLETED"
        ? idempotent
          ? "El pago de cuotas ya estaba registrado y cubierto; no se duplicó."
          : "Pago manual consolidado registrado y cobertura financiera aplicada."
        : "El pago quedó registrado como aprobado, pero la emisión/cobertura quedó pendiente de recuperación sin volver a cobrar.",
    };
  }

  private async requirePerson(personId: number) {
    const person = await this.db.person.findUnique({
      where: { id: personId },
      select: {
        id: true,
        documentType: true,
        documentNumber: true,
        firstName: true,
        paternalLastName: true,
        maternalLastName: true,
        addresses: { orderBy: [{ isPrimary: "desc" }, { id: "desc" }], take: 1, select: { street: true } },
        contacts: { orderBy: [{ isPrimary: "desc" }, { id: "desc" }], take: 1, select: { email: true } },
        sieAssociateRecords: { where: { provider: { in: ["SIE", "AFILIACIONES"] } }, orderBy: { id: "asc" }, take: 1, select: { externalCode: true, sourceType: true } },
      },
    });
    if (!person) throw new QuotaAdvancePaymentError("El asociado no existe.", "PERSON_NOT_FOUND", 404);
    return {
      personId: person.id,
      fullName: [person.firstName, person.paternalLastName, person.maternalLastName].filter(Boolean).join(" "),
      documentType: person.documentType,
      documentNumber: person.documentNumber,
      institutionalCode: person.sieAssociateRecords[0]?.externalCode ?? null,
      categoryCode: person.sieAssociateRecords[0]?.sourceType ?? null,
      email: person.contacts[0]?.email ?? null,
      address: person.addresses[0]?.street ?? null,
    };
  }

  public async confirmedMembershipEnd(personId: number): Promise<string | null> {
    if (!Number.isInteger(personId) || personId < 1) return null;
    const rows = await this.db.associateQuota.findMany({
      where: {
        personId,
        concept: "CUOTA",
        isPresentInLastSuccessfulSync: true,
        paidAt: { not: null },
        OR: [
          { accountingStatus: "FACTURADO" },
          { financialStatus: "PAGADA" },
          { sourceKey: { startsWith: "AFILIACIONES|" } },
        ],
      },
      select: { periodEnd: true, year: true },
    });
    const ends = rows.map((row) => row.periodEnd).filter((date): date is Date => date instanceof Date);
    if (ends.length === 0) return null;
    return ends.reduce((latest, date) => (date > latest ? date : latest)).toISOString().slice(0, 10);
  }
}

function validateManualInput(input: ManualQuotaPaymentInput): void {
  if (!Number.isInteger(input.personId) || input.personId < 1) throw new QuotaAdvancePaymentError("Asociado inválido.", "INVALID_INPUT", 400);
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(input.idempotencyKey)) throw new QuotaAdvancePaymentError("La clave de idempotencia no es válida.", "INVALID_INPUT", 400);
  if (!Array.isArray(input.quotaIds) || input.quotaIds.length === 0 || input.quotaIds.some((id) => !Number.isInteger(id) || id < 1)) {
    throw new QuotaAdvancePaymentError("Seleccione al menos una cuota válida.", "INVALID_INPUT", 400);
  }
  if (!ALLOWED_MANUAL_METHODS.includes(input.method)) throw new QuotaAdvancePaymentError("El medio de pago manual no es válido.", "INVALID_INPUT", 400);
  if (!(input.paidAt instanceof Date) || Number.isNaN(input.paidAt.getTime())) throw new QuotaAdvancePaymentError("La fecha de pago no es válida.", "INVALID_INPUT", 400);
  if (input.paidAt.getTime() > Date.now() + 5 * 60 * 1000) throw new QuotaAdvancePaymentError("La fecha de pago no puede ser futura.", "INVALID_INPUT", 400);
  if (input.reference && (input.reference.trim().length < 3 || input.reference.trim().length > 100)) throw new QuotaAdvancePaymentError("Ingrese una referencia válida.", "INVALID_INPUT", 400);
}

function resolveDirectBilling(
  person: {
    documentType: string;
    documentNumber: string;
    firstName: string;
    paternalLastName: string;
    maternalLastName: string | null;
    addresses: Array<{ street: string; countryId: number | null }>;
    contacts: Array<{ email: string | null }>;
  },
  rawBilling: unknown,
) {
  if (rawBilling != null) {
    const parsed = billingDataSchema.safeParse(rawBilling);
    if (!parsed.success) throw new QuotaAdvancePaymentError("Complete correctamente los datos de facturación.", "INVALID_INPUT", 400);
    return buildManualPaymentBillingFromInput(parsed.data, 0, person.addresses[0]?.countryId ?? null);
  }
  const documentType = person.documentType === "DNI"
    ? BillingDocumentType.DNI
    : person.documentType === "CE"
      ? BillingDocumentType.CE
      : person.documentType === "PASSPORT"
        ? BillingDocumentType.PASSPORT
        : null;
  const fullName = [person.firstName, person.paternalLastName, person.maternalLastName].filter(Boolean).join(" ").trim();
  const address = person.addresses[0];
  if (!documentType || !fullName || !person.documentNumber) {
    throw new QuotaAdvancePaymentError("Faltan datos obligatorios del asociado para la boleta.", "INCOMPLETE_BILLING", 422);
  }
  return {
    paymentId: 0,
    taxId: person.documentNumber,
    businessName: fullName,
    billingAddress: address?.street?.trim() || null,
    billingEmail: person.contacts[0]?.email?.trim() || null,
    documentType,
    receiptType: BillingReceiptType.BOLETA,
    billingContact: fullName,
    countryId: address?.countryId ?? null,
    verificationSource: BillingVerificationSource.PERSON_DATA,
    verificationStatus: BillingVerificationStatus.VERIFIED,
  };
}

const defaultVoucherIssuer: QuotaVoucherIssuer = async (input) => {
  if (isAdvanceQuotasSimulationEnabled()) {
    return {
      voucher: 900_000_000 + input.paymentId,
      mode: "SIMULATED_LOCAL",
      reference: `SIM-${input.operationNumber}`,
    };
  }
  const issued = await new SieQuotaPaymentAdapter().sendManual(input);
  if (issued.voucher == null) {
    throw new QuotaAdvancePaymentError("SIE no devolvió un número de voucher válido para el pago manual.", "SIE_INVALID_RESPONSE", 502);
  }
  return { voucher: issued.voucher, mode: "SIE", reference: issued.reference };
};

function toInstitutionalPerson(person: NonNullable<PaymentWithDetails["person"]>): SieQuotaPaymentPersonData {
  return {
    documentType: person.documentType,
    documentNumber: person.documentNumber,
    firstName: person.firstName,
    paternalLastName: person.paternalLastName,
    maternalLastName: person.maternalLastName,
    gender: person.gender,
    address: person.addresses[0]?.street ?? null,
    phone: person.contacts[0]?.phoneNumber ?? null,
    email: person.contacts[0]?.email ?? null,
    affiliateType: person.sieAssociateRecords[0]?.sourceType ?? null,
  };
}

function toInstitutionalBilling(billing: PaymentWithDetails["billing"]): SieQuotaPaymentBillingData {
  if (!billing) return null;
  return {
    receiptType: billing.receiptType,
    documentType: billing.documentType,
    taxId: billing.taxId,
    businessName: billing.businessName,
    billingAddress: billing.billingAddress,
    billingEmail: billing.billingEmail,
    billingContact: billing.billingContact,
  };
}

function stripBillingPaymentId<T extends { paymentId: number }>(value: T): Omit<T, "paymentId"> {
  const { paymentId: _ignored, ...rest } = value;
  return rest;
}

function mapMembershipType(value: string): string {
  const normalized = value.trim().toUpperCase();
  if (normalized === "E" || normalized === "ESTUDIANTE" || normalized === "STUDENT") return "Estudiante";
  return "Activo";
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
