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
import { billingDataSchema, type BillingDataInput } from "@/modules/afiliaciones/payments/DTOs/billing.schema";
import type { PaymentGatewayResult } from "@/modules/afiliaciones/payments/Repositories/Interfaces/IPaymentRepository";
import type { PaymentProvider, PaymentProviderCommand } from "@/modules/afiliaciones/payments/Providers/PaymentProvider";
import { PaymentMethod as PaymentMethodEnum } from "@prisma/client";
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
} from "./QuotaAdvanceEligibilityService";
import {
  SieQuotaPaymentAdapter,
  type QuotaInstitutionalPortInput,
  type SieQuotaPaymentBillingData,
  type SieQuotaPaymentPersonData,
} from "./SieQuotaPaymentAdapter";

export type QuotaGatewayOutcome = "PAID" | "PENDING" | "FAILED" | "PENDING_RECOVERY";

export type QuotaInstitutionalPaymentNotification = {
  voucher: number | null;
  mode: "SIMULATED_LOCAL" | "SIE";
  reference: string;
};

export type QuotaInstitutionalPaymentPort = (input: QuotaInstitutionalPortInput) => Promise<QuotaInstitutionalPaymentNotification>;

export type QuotaGatewayInitiateInput = {
  personId: number;
  actorUserId?: number;
  idempotencyKey: string;
  quotaIds: number[];
  billing?: unknown;
  clientIp?: string;
};

export type QuotaGatewayResult = {
  outcome: QuotaGatewayOutcome;
  paymentId: number;
  idempotent: boolean;
  personId: number;
  totalAmount: string;
  currency: "PEN" | "USD";
  gateway: string;
  transactionId: string | null;
  authorizationCode: string | null;
  voucher: number | null;
  voucherMode: string | null;
  membershipEnd: string | null;
  checkout?: unknown;
  lines: Array<{
    quotaId: number | null;
    sourceKey: string;
    year: number;
    amount: string;
    currency: string;
    status: string;
  }>;
  recoveryError?: string | null;
  message: string;
};

export class QuotaGatewayError extends Error {
  public constructor(message: string, public readonly code: string, public readonly status: number, public readonly details?: unknown) {
    super(message);
    this.name = "QuotaGatewayError";
  }
}

type Db = PrismaClient;

const gatewayPaymentInclude = {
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

type GatewayPayment = Prisma.PaymentGetPayload<{ include: typeof gatewayPaymentInclude }>;

type AuthorizingProvider = PaymentProvider & {
  authorize?(command: Pick<PaymentProviderCommand, "paymentId" | "applicationId" | "amount" | "currency">, transactionToken: string, paymentChannel?: string): Promise<{ result: PaymentGatewayResult }>;
};

export class AssociateQuotaGatewayService {
  private readonly eligibility: QuotaAdvanceEligibilityService;
  private readonly coverage: Pick<ManualPaymentCoverageService, "apply">;
  private readonly reservations: ReservationPort;
  private readonly institutional: QuotaInstitutionalPaymentPort;

  public constructor(private readonly dependencies: {
    db?: Db;
    provider: AuthorizingProvider;
    eligibility?: QuotaAdvanceEligibilityService;
    coverage?: Pick<ManualPaymentCoverageService, "apply">;
    reservations?: ReservationPort;
    institutional?: QuotaInstitutionalPaymentPort;
  }) {
    this.db = dependencies.db ?? prisma;
    this.provider = dependencies.provider;
    this.eligibility = dependencies.eligibility ?? new QuotaAdvanceEligibilityService(this.db);
    this.coverage = dependencies.coverage ?? new ManualPaymentCoverageService({ db: this.db });
    this.reservations = dependencies.reservations ?? new FinancialObligationReservationService();
    this.institutional = dependencies.institutional ?? defaultInstitutionalPaymentPort;
  }

  private readonly db: Db;
  private readonly provider: AuthorizingProvider;

  public async initiate(input: QuotaGatewayInitiateInput): Promise<QuotaGatewayResult> {
    validateGatewayInput(input);
    const existing = await this.findPaymentByIdempotency(input.idempotencyKey);
    if (existing) {
      if (existing.personId !== input.personId) throw new QuotaGatewayError("La clave de idempotencia pertenece a otro asociado.", "IDEMPOTENCY_CONFLICT", 409);
      return this.resume(existing);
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
        createdAt: true,
        addresses: { orderBy: [{ isPrimary: "desc" }, { id: "desc" }], take: 1, select: { street: true, countryId: true, district: { select: { name: true, province: { select: { department: { select: { name: true } } } } } }, country: { select: { isoCode: true } } } },
        contacts: { orderBy: [{ isPrimary: "desc" }, { id: "desc" }], take: 1, select: { email: true, phoneNumber: true } },
      },
    });
    if (!person) throw new QuotaGatewayError("El asociado no existe.", "PERSON_NOT_FOUND", 404);
    const quotaIds = [...new Set(input.quotaIds)];
    const quotas = await this.db.associateQuota.findMany({
      where: { id: { in: quotaIds }, personId: input.personId, isPresentInLastSuccessfulSync: true },
      orderBy: [{ year: "asc" }, { id: "asc" }],
    });
    if (quotas.length !== quotaIds.length) throw new QuotaGatewayError("Una o más cuotas no existen para el asociado.", "QUOTA_NOT_FOUND", 404);
    const invalid = quotas.find((quota) => quota.concept !== "CUOTA" || quota.accountingStatus !== "PENDIENTE" || ["PAGADA", "ANULADA", "EXONERADA", "DESCONOCIDA"].includes(String(quota.financialStatus ?? "")));
    if (invalid) throw new QuotaGatewayError(`La cuota ${invalid.year} no está pendiente de pago o no es exigible.`, "QUOTA_NOT_PAYABLE", 409);
    const partial = quotas.find((quota) => quota.financialStatus === "PARCIAL" || (quota.paidAmount != null && Number(quota.paidAmount) > 0 && Number(quota.balanceAmount ?? quota.amount) > 0));
    if (partial) throw new QuotaGatewayError(`La cuota ${partial.year} tiene un pago parcial; su tratamiento no está habilitado hasta definición institucional.`, "PARTIAL_PAYMENT_NOT_SUPPORTED", 409);
    if (quotas.some((quota) => quota.currency !== "S/")) throw new QuotaGatewayError("La pasarela habilitada solo admite cuotas en soles (PEN).", "CURRENCY_NOT_SUPPORTED", 409);
    const totalMinor = quotas.reduce((sum, quota) => sum + Math.round(Number(quota.amount) * 100), 0);
    if (totalMinor <= 0) throw new QuotaGatewayError("La selección no tiene importe por cobrar.", "INVALID_INPUT", 400);
    try {
      await this.eligibility.assertCanPay(input.personId, quotas.map((quota) => quota.year));
    } catch (error) {
      if (error instanceof QuotaAdvanceEligibilityError) throw new QuotaGatewayError(error.message, error.code, error.status, { blockingDebts: error.blocking });
      throw error;
    }
    const billing = resolveGatewayBilling(person, input.billing);
    this.provider.assertReady();

    const created = await this.db.$transaction(async (tx) => {
      const payment = await tx.payment.create({
        data: {
          applicationId: null,
          personId: person.id,
          idempotencyKey: input.idempotencyKey,
          gateway: this.provider.gateway,
          totalAmount: new Prisma.Decimal((totalMinor / 100).toFixed(2)),
          registrationAmount: new Prisma.Decimal(0),
          membershipFeeAmount: new Prisma.Decimal((totalMinor / 100).toFixed(2)),
          currency: Currency.PEN,
          status: PaymentStatus.PENDING,
          paymentChannel: "GATEWAY_QUOTA",
          gatewayPayload: {
            gatewayQuotaPayment: true,
            operationNumber: `GQP-${input.idempotencyKey}`.slice(0, 40),
            idempotencyKey: input.idempotencyKey,
            quotaYears: quotas.map((quota) => quota.year),
          },
          billing: { create: stripPaymentId(billing) },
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
        include: gatewayPaymentInclude,
      });
      let reservation;
      try {
        reservation = await this.reservations.reserve({
          documentType: person.documentType,
          documentNumber: person.documentNumber,
          personId: person.id,
          obligations: quotas.map((quota) => ({ concept: "CUOTA" as const, year: quota.year, currency: quota.currency })),
          kind: "GATEWAY_ORDER",
          ownerType: "PAYMENT",
          ownerRef: String(payment.id),
        }, tx);
      } catch (error) {
        if (error instanceof ReservationUnavailableError) throw new QuotaGatewayError("No se pudo verificar la disponibilidad de las cuotas.", "RESERVATION_UNAVAILABLE", 503);
        throw error;
      }
      if (!reservation.ok) throw new QuotaGatewayError("Una cuota seleccionada ya está reservada por otro pago o voucher en curso.", "OBLIGATION_RESERVED", 409);
      return payment;
    });

    const command: PaymentProviderCommand = {
      paymentId: created.id,
      applicationId: null,
      billingData: resolveBillingInput(person, input.billing),
      amount: Number(created.totalAmount),
      currency: "PEN",
      customer: {
        email: person.contacts[0]?.email ?? resolveBillingInput(person, input.billing).emailFacturacion,
        firstName: person.firstName,
        lastName: person.paternalLastName,
        clientIp: input.clientIp,
        phone: person.contacts[0]?.phoneNumber ?? undefined,
        personId: person.id,
        documentNumber: person.documentNumber,
        registeredAt: person.createdAt,
        address: person.addresses[0]
          ? {
              street: person.addresses[0].street,
              city: person.addresses[0].district?.name ?? "",
              state: person.addresses[0].district?.province?.department?.name ?? "",
              countryCode: person.addresses[0].country?.isoCode ?? "",
            }
          : null,
      },
    };

    let providerResult: PaymentGatewayResult;
    try {
      providerResult = await this.provider.initiate(command);
    } catch (error) {
      await this.failPayment(created.id, "GATEWAY_INITIATION_FAILED", error instanceof Error ? error.message : "No se pudo iniciar el pago.");
      throw new QuotaGatewayError("No se pudo iniciar la sesión de pago.", "GATEWAY_UNAVAILABLE", 503);
    }

    if (providerResult.status === PaymentStatus.PAID) {
      return this.persistPaid(created.id, providerResult);
    }
    if (providerResult.status === PaymentStatus.FAILED) {
      await this.persistFailed(created.id, providerResult);
      return this.buildResult(await this.findPaymentById(created.id), "FAILED", false, null);
    }
    await this.db.payment.update({
      where: { id: created.id },
      data: {
        gatewayPayload: {
          gatewayQuotaPayment: true,
          operationNumber: `GQP-${input.idempotencyKey}`.slice(0, 40),
          idempotencyKey: input.idempotencyKey,
          quotaYears: quotas.map((quota) => quota.year),
          checkout: (providerResult.checkout ?? null) as unknown as Prisma.InputJsonValue,
        },
      },
    });
    return this.buildResult(await this.findPaymentById(created.id), "PENDING", false, null, providerResult.checkout);
  }

  /** Confirma una orden pendiente (callback o autorización Niubiz). */
  public async authorize(paymentId: number, transactionToken: string, paymentChannel?: string, correlationId = `gateway-quota:${paymentId}`): Promise<QuotaGatewayResult> {
    const payment = await this.findPaymentById(paymentId);
    if (payment.status === PaymentStatus.PAID) return this.recoverApproved(payment, correlationId);
    if (payment.status === PaymentStatus.FAILED) return this.buildResult(payment, "FAILED", true, null);
    if (payment.status !== PaymentStatus.PENDING) throw new QuotaGatewayError("El pago ya está siendo procesado o no puede autorizarse.", "PAYMENT_PROCESSING", 409);
    if (payment.paymentChannel !== "GATEWAY_QUOTA") throw new QuotaGatewayError("El pago no corresponde a una orden de cuotas.", "INVALID_PAYMENT", 409);
    if (!transactionToken) throw new QuotaGatewayError("Falta el token de transacción.", "INVALID_INPUT", 400);
    const person = payment.person;
    if (!person) throw new QuotaGatewayError("El pago no tiene asociado vinculado.", "PERSON_NOT_FOUND", 409);
    try {
      await this.eligibility.assertCanPay(person.id, payment.quotaDetails.map((detail) => detail.year));
    } catch (error) {
      if (error instanceof QuotaAdvanceEligibilityError) throw new QuotaGatewayError(error.message, error.code, error.status, { blockingDebts: error.blocking });
      throw error;
    }
    const claimed = await this.db.payment.updateMany({ where: { id: paymentId, status: PaymentStatus.PENDING }, data: { status: PaymentStatus.PROCESSING } });
    if (claimed.count !== 1) throw new QuotaGatewayError("El pago ya está siendo procesado.", "PAYMENT_PROCESSING", 409);

    let result: PaymentGatewayResult;
    try {
      if (typeof this.provider.authorize === "function") {
        const authorized = await this.provider.authorize({
          paymentId: payment.id,
          applicationId: null,
          amount: Number(payment.totalAmount),
          currency: "PEN",
        }, transactionToken, paymentChannel);
        result = authorized.result;
      } else {
        throw new QuotaGatewayError("El proveedor de pago no soporta autorización.", "GATEWAY_NOT_READY", 503);
      }
      if (result.status === PaymentStatus.PAID && !paymentMatches(payment, result)) {
        throw new QuotaGatewayError("La respuesta del proveedor no coincide con la orden persistida.", "GATEWAY_MISMATCH", 502);
      }
      if (result.status === PaymentStatus.PAID) return this.persistPaid(payment.id, result);
      if (result.status === PaymentStatus.FAILED) {
        await this.persistFailed(payment.id, result);
        return this.buildResult(await this.findPaymentById(payment.id), "FAILED", false, null);
      }
      await this.db.payment.update({ where: { id: payment.id }, data: { status: PaymentStatus.PENDING } });
      return this.buildResult(await this.findPaymentById(payment.id), "PENDING", false, null);
    } catch (error) {
      await this.db.payment.updateMany({ where: { id: payment.id, status: PaymentStatus.PROCESSING }, data: { status: PaymentStatus.PENDING } });
      if (error instanceof QuotaGatewayError) throw error;
      throw new QuotaGatewayError("No se pudo confirmar la autorización; el pago permanece pendiente.", "GATEWAY_UNCERTAIN", 502);
    }
  }

  public async recoverApprovedById(paymentId: number, correlationId = `gateway-recover:${paymentId}`): Promise<QuotaGatewayResult> {
    const payment = await this.findPaymentById(paymentId);
    if (payment.paymentChannel !== "GATEWAY_QUOTA") throw new QuotaGatewayError("El pago no corresponde a una orden de cuotas.", "INVALID_PAYMENT", 409);
    return this.recoverApproved(payment, correlationId);
  }

  public async recoverApproved(payment: GatewayPayment, correlationId = `gateway-recover:${payment.id}`): Promise<QuotaGatewayResult> {
    if (payment.status !== PaymentStatus.PAID) throw new QuotaGatewayError("El pago no está aprobado.", "PAYMENT_NOT_PAID", 409);
    if (payment.quotaDetails.every((detail) => detail.status === "COVERED")) {
      return this.buildResult(payment, "PAID", true, null);
    }
    const payload = asRecord(payment.gatewayPayload);
    const existingVoucher = payment.quotaDetails.find((detail) => detail.voucher != null)?.voucher ?? null;
    let voucher = existingVoucher;
    let mode = typeof payload.voucherMode === "string" ? payload.voucherMode : null;
    try {
      if (voucher == null) {
        const notified = await this.institutional({
          paymentId: payment.id,
          personId: payment.personId ?? 0,
          operationNumber: (typeof payload.operationNumber === "string" ? payload.operationNumber : `GQP-${payment.id}`).slice(0, 40),
          totalAmount: payment.totalAmount.toFixed(2),
          currency: "S/",
          lines: payment.quotaDetails.map((detail) => ({ year: detail.year, concept: "CUOTA" as const, currency: detail.currency, amount: detail.amount.toFixed(2) })),
          person: payment.person ? toInstitutionalPerson(payment.person) : {
            documentType: "DNI",
            documentNumber: "",
            firstName: "",
            paternalLastName: "",
            maternalLastName: null,
            gender: null,
            address: null,
            phone: null,
            email: null,
            affiliateType: null,
          },
          billing: toInstitutionalBilling(payment.billing),
          paidAt: payment.paymentDate ?? new Date(),
          paymentMethod: payment.paymentMethod,
          paymentBrand: payment.paymentBrand,
          reference: payment.transactionId,
          cardType: payment.cardType,
        });
        voucher = notified.voucher;
        mode = notified.mode;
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
        personId: payment.personId ?? 0,
        documentType: payment.person?.documentType ?? "DNI",
        documentNumber: payment.person?.documentNumber ?? "",
        paymentId: payment.id,
        voucher,
        membershipType: mapMembershipType(payment.quotaDetails[0]?.membershipType ?? "A"),
        services,
        coveredAt: payment.paymentDate ?? new Date(),
      });
      const coveredAt = payment.paymentDate ?? new Date();
      await this.db.$transaction(async (tx) => {
        await tx.paymentQuotaDetail.updateMany({ where: { paymentId: payment.id }, data: { status: "COVERED", voucher, coveredAt } });
        await tx.payment.update({
          where: { id: payment.id },
          data: {
            gatewayPayload: {
              ...payload,
              voucher,
              voucherMode: mode,
              coverageStatus: "COVERED",
              recoveryError: null,
              coveredAt: coveredAt.toISOString(),
            },
          },
        });
        await tx.auditLog.create({
          data: {
            traceId: correlationId,
            userId: null,
            action: "ADVANCE_QUOTA_GATEWAY_PAYMENT_COVERED",
            entity: "Payment",
            entityId: String(payment.id),
            newValues: {
              personId: payment.personId,
              voucher,
              voucherMode: mode,
              years: payment.quotaDetails.map((detail) => detail.year),
              totalAmount: payment.totalAmount.toFixed(2),
            },
          },
        });
      });
      await this.reservations.markConfirmed("PAYMENT", String(payment.id));
      const refreshed = await this.findPaymentById(payment.id);
      return this.buildResult(refreshed, "PAID", false, null);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Error de cobertura posterior al pago.";
      await this.reservations.markUncertain("PAYMENT", String(payment.id));
      await this.db.payment.update({
        where: { id: payment.id },
        data: {
          gatewayPayload: {
            ...payload,
            voucher,
            voucherMode: mode,
            coverageStatus: voucher == null ? "PENDING_SIE" : "ISSUED_PENDING_COVERAGE",
            recoveryError: message.slice(0, 500),
          },
        },
      }).catch(() => undefined);
      await this.db.auditLog.create({
        data: {
          traceId: correlationId,
          userId: null,
          action: "ADVANCE_QUOTA_GATEWAY_PAYMENT_RECOVERY_PENDING",
          entity: "Payment",
          entityId: String(payment.id),
          newValues: { personId: payment.personId, error: message.slice(0, 500), voucher },
        },
      }).catch(() => undefined);
      return this.buildResult(await this.findPaymentById(payment.id), "PENDING_RECOVERY", false, message);
    }
  }

  private async persistPaid(paymentId: number, result: PaymentGatewayResult): Promise<QuotaGatewayResult> {
    await this.db.$transaction(async (tx) => {
      await tx.payment.update({
        where: { id: paymentId },
        data: {
          status: PaymentStatus.PAID,
          transactionId: result.transactionId,
          authorizationCode: result.authorizationCode,
          responseCode: result.responseCode,
          gatewayTransactionDate: result.gatewayTransactionDate ?? new Date(),
          paymentDate: result.gatewayTransactionDate ?? new Date(),
          cardBrand: result.cardBrand,
          maskedCard: result.maskedCard,
          paymentChannel: "GATEWAY_QUOTA",
          actionCode: result.actionCode,
          cardType: result.cardType,
          traceNumber: result.traceNumber,
          paymentMethod: result.paymentMethod ?? PaymentMethodEnum.CARD,
          paymentBrand: result.paymentBrand ?? result.cardBrand ?? null,
          gatewayPayload: result.gatewayPayload,
          failureCode: null,
          failureReason: null,
          failureAt: null,
        },
      });
    });
    const payment = await this.findPaymentById(paymentId);
    return this.recoverApproved(payment);
  }

  private async persistFailed(paymentId: number, result: PaymentGatewayResult): Promise<void> {
    const payment = await this.findPaymentById(paymentId);
    await this.db.$transaction(async (tx) => {
      await tx.payment.update({
        where: { id: paymentId },
        data: {
          status: PaymentStatus.FAILED,
          transactionId: result.transactionId,
          authorizationCode: result.authorizationCode,
          responseCode: result.responseCode,
          gatewayTransactionDate: result.gatewayTransactionDate,
          cardBrand: result.cardBrand,
          maskedCard: result.maskedCard,
          paymentChannel: "GATEWAY_QUOTA",
          failureCode: result.failureCode ?? result.responseCode ?? "REJECTED",
          failureReason: result.failureReason ?? "Pago rechazado por la pasarela.",
          failureAt: new Date(),
          actionCode: result.actionCode,
          cardType: result.cardType,
          traceNumber: result.traceNumber,
          paymentMethod: result.paymentMethod ?? PaymentMethodEnum.UNKNOWN,
          paymentBrand: result.paymentBrand ?? null,
          gatewayPayload: result.gatewayPayload,
        },
      });
      await tx.paymentQuotaDetail.updateMany({ where: { paymentId }, data: { status: "FAILED" } });
      await tx.auditLog.create({
        data: {
          action: "ADVANCE_QUOTA_GATEWAY_PAYMENT_FAILED",
          entity: "Payment",
          entityId: String(paymentId),
          newValues: { personId: payment.personId, years: payment.quotaDetails.map((detail) => detail.year), responseCode: result.responseCode ?? null },
        },
      });
    });
    await this.reservations.release("PAYMENT", String(paymentId));
  }

  private async failPayment(paymentId: number, code: string, reason: string): Promise<void> {
    await this.persistFailed(paymentId, {
      status: PaymentStatus.FAILED,
      failureCode: code,
      failureReason: reason.slice(0, 300),
      responseCode: code,
    });
  }

  private async resume(payment: GatewayPayment): Promise<QuotaGatewayResult> {
    if (payment.status === PaymentStatus.PAID) return this.recoverApproved(payment);
    if (payment.status === PaymentStatus.FAILED) return this.buildResult(payment, "FAILED", true, null);
    return this.buildResult(payment, "PENDING", true, null, asRecord(payment.gatewayPayload).checkout);
  }

  private async findPaymentById(paymentId: number): Promise<GatewayPayment> {
    const payment = await this.db.payment.findUnique({
      where: { id: paymentId },
      include: gatewayPaymentInclude,
    });
    if (!payment) throw new QuotaGatewayError("El pago no existe.", "PAYMENT_NOT_FOUND", 404);
    return payment;
  }

  private async findPaymentByIdempotency(idempotencyKey: string): Promise<GatewayPayment | null> {
    return this.db.payment.findUnique({
      where: { idempotencyKey },
      include: gatewayPaymentInclude,
    });
  }

  private async buildResult(payment: GatewayPayment, outcome: QuotaGatewayOutcome, idempotent: boolean, recoveryError: string | null, checkout?: unknown): Promise<QuotaGatewayResult> {
    const payload = asRecord(payment.gatewayPayload);
    return {
      outcome,
      paymentId: payment.id,
      idempotent,
      personId: payment.personId ?? payment.person?.id ?? 0,
      totalAmount: payment.totalAmount.toFixed(2),
      currency: payment.currency === "USD" ? "USD" : "PEN",
      gateway: payment.gateway,
      transactionId: payment.transactionId,
      authorizationCode: payment.authorizationCode,
      voucher: typeof payload.voucher === "number" ? payload.voucher : payment.quotaDetails.find((detail) => detail.voucher != null)?.voucher ?? null,
      voucherMode: typeof payload.voucherMode === "string" ? payload.voucherMode : null,
      membershipEnd: await confirmedMembershipEnd(this.db, payment.personId ?? 0),
      ...(checkout !== undefined ? { checkout } : {}),
      lines: payment.quotaDetails.map((detail) => ({
        quotaId: detail.quotaId,
        sourceKey: detail.sourceKey,
        year: detail.year,
        amount: detail.amount.toFixed(2),
        currency: detail.currency,
        status: detail.status,
      })),
      recoveryError,
      message: outcome === "PAID"
        ? idempotent
          ? "El pago por pasarela ya estaba confirmado; no se duplicó."
          : "Pago por pasarela confirmado y obligaciones cubiertas."
        : outcome === "FAILED"
          ? "Pago rechazado por la pasarela; no se generó cobertura."
          : outcome === "PENDING_RECOVERY"
            ? "Pago aprobado por la pasarela, con cobertura pendiente de recuperación sin volver a cobrar."
            : "Sesión de pago iniciada; complete el Checkout para confirmar.",
    };
  }
}

function validateGatewayInput(input: QuotaGatewayInitiateInput): void {
  if (!Number.isInteger(input.personId) || input.personId < 1) throw new QuotaGatewayError("Asociado inválido.", "INVALID_INPUT", 400);
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(input.idempotencyKey)) throw new QuotaGatewayError("La clave de idempotencia no es válida.", "INVALID_INPUT", 400);
  if (!Array.isArray(input.quotaIds) || input.quotaIds.length === 0 || input.quotaIds.some((id) => !Number.isInteger(id) || id < 1)) {
    throw new QuotaGatewayError("Seleccione al menos una cuota válida.", "INVALID_INPUT", 400);
  }
}

function paymentMatches(payment: GatewayPayment, result: PaymentGatewayResult & { gatewayAmount?: number; gatewayCurrency?: string; gatewayPurchaseNumber?: string }): boolean {
  if (typeof result.gatewayAmount === "number" && Math.abs(result.gatewayAmount - Number(payment.totalAmount)) >= 0.001) return false;
  if (result.gatewayCurrency && result.gatewayCurrency !== payment.currency) return false;
  if (result.gatewayPurchaseNumber && result.gatewayPurchaseNumber !== String(payment.id)) return false;
  return true;
}

function resolveBillingInput(
  person: {
    documentType: string;
    documentNumber: string;
    firstName: string;
    paternalLastName: string;
    maternalLastName: string | null;
    addresses: Array<{ street: string }>;
    contacts: Array<{ email: string | null }>;
  },
  rawBilling: unknown,
): BillingDataInput {
  if (rawBilling != null) {
    const parsed = billingDataSchema.safeParse(rawBilling);
    if (!parsed.success) throw new QuotaGatewayError("Complete correctamente los datos de facturación.", "INVALID_INPUT", 400);
    return parsed.data;
  }
  const fullName = [person.firstName, person.paternalLastName, person.maternalLastName].filter(Boolean).join(" ").trim();
  const tipoDocumento = person.documentType === "DNI" ? "DNI" : person.documentType === "CE" ? "CE" : person.documentType === "PASSPORT" ? "PASSPORT" : null;
  if (!tipoDocumento || !fullName) throw new QuotaGatewayError("Faltan datos de facturación del asociado.", "INCOMPLETE_BILLING", 422);
  return billingDataSchema.parse({
    tipoDocumento,
    numeroDocumento: person.documentNumber,
    razonSocial: fullName,
    direccionFiscal: person.addresses[0]?.street?.trim() || "No registrada",
    responsable: fullName,
    emailFacturacion: person.contacts[0]?.email?.trim() || "sin-correo@example.invalid",
  });
}

function resolveGatewayBilling(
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
  const data = resolveBillingInput(person, rawBilling);
  const isInvoice = data.tipoDocumento === "RUC";
  return {
    paymentId: 0,
    taxId: data.numeroDocumento,
    businessName: data.razonSocial,
    billingAddress: data.direccionFiscal?.trim() || null,
    billingEmail: data.emailFacturacion?.trim() || null,
    documentType: data.tipoDocumento as BillingDocumentType,
    receiptType: isInvoice ? BillingReceiptType.FACTURA : BillingReceiptType.BOLETA,
    billingContact: data.responsable?.trim() || null,
    countryId: person.addresses[0]?.countryId ?? null,
    verificationSource: isInvoice ? BillingVerificationSource.SUNAT : BillingVerificationSource.PERSON_DATA,
    verificationStatus: BillingVerificationStatus.VERIFIED,
  };
}

function stripPaymentId<T extends { paymentId: number }>(value: T): Omit<T, "paymentId"> {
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

async function confirmedMembershipEnd(db: Db, personId: number): Promise<string | null> {
  if (!Number.isInteger(personId) || personId < 1) return null;
  const rows = await db.associateQuota.findMany({
    where: {
      personId,
      concept: "CUOTA",
      isPresentInLastSuccessfulSync: true,
      paidAt: { not: null },
      OR: [{ accountingStatus: "FACTURADO" }, { financialStatus: "PAGADA" }, { sourceKey: { startsWith: "AFILIACIONES|" } }],
    },
    select: { periodEnd: true },
  });
  const ends = rows.map((row) => row.periodEnd).filter((date): date is Date => date instanceof Date);
  if (ends.length === 0) return null;
  return ends.reduce((latest, date) => (date > latest ? date : latest)).toISOString().slice(0, 10);
}

const defaultInstitutionalPaymentPort: QuotaInstitutionalPaymentPort = async (input) => {
  if (isAdvanceQuotasSimulationEnabled()) {
    return { voucher: 910_000_000 + input.paymentId, mode: "SIMULATED_LOCAL", reference: `SIM-${input.operationNumber}` };
  }
  const notified = await new SieQuotaPaymentAdapter().sendGateway(input);
  return { voucher: notified.voucher, mode: "SIE", reference: notified.reference };
};

function toInstitutionalPerson(person: NonNullable<GatewayPayment["person"]>): SieQuotaPaymentPersonData {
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

function toInstitutionalBilling(billing: GatewayPayment["billing"]): SieQuotaPaymentBillingData {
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
