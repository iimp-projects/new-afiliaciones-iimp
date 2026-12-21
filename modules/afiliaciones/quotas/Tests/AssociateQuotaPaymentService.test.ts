import { beforeEach, describe, expect, it, vi } from "vitest";
import { PaymentMethod, Prisma } from "@prisma/client";
import { VoucherRequestError } from "@/modules/afiliaciones/vouchers/Models/VoucherRequest";
import { AssociateQuotaPaymentService, QuotaAdvancePaymentError } from "../Services/AssociateQuotaPaymentService";

const person = {
  id: 7,
  documentType: "DNI",
  documentNumber: "12345678",
  firstName: "Ana",
  paternalLastName: "Perez",
  maternalLastName: "Lopez",
  gender: "FEMALE",
  addresses: [{ street: "Av. Prueba 123", countryId: 1 }],
  contacts: [{ email: "ana@example.com", phoneNumber: "999888777" }],
  sieAssociateRecords: [{ sourceType: "A", externalCode: "00212" }],
};

const quotas = [
  { id: 11, personId: 7, sourceKey: "AFILIACIONES|7|CUOTA|2026|1", concept: "CUOTA", quotaNumber: 1, year: 2026, currency: "S/", amount: new Prisma.Decimal("150.00"), accountingStatus: "PENDIENTE", financialStatus: "PENDIENTE", membershipType: "A", periodStart: new Date("2026-01-01"), periodEnd: new Date("2026-12-31"), paidAmount: null, balanceAmount: null, isPresentInLastSuccessfulSync: true },
  { id: 12, personId: 7, sourceKey: "AFILIACIONES|7|CUOTA|2027|1", concept: "CUOTA", quotaNumber: 1, year: 2027, currency: "S/", amount: new Prisma.Decimal("150.00"), accountingStatus: "PENDIENTE", financialStatus: "PENDIENTE", membershipType: "A", periodStart: new Date("2027-01-01"), periodEnd: new Date("2027-12-31"), paidAmount: null, balanceAmount: null, isPresentInLastSuccessfulSync: true },
];

const billing = {
  tipoDocumento: "DNI",
  numeroDocumento: "12345678",
  razonSocial: "Ana Perez Lopez",
  direccionFiscal: "Av. Prueba 123",
  responsable: "Ana Perez Lopez",
  emailFacturacion: "ana@example.com",
};

function setup(overrides: Record<string, unknown> = {}) {
  const payments = new Map<number, Record<string, unknown>>();
  const includePayment = (payment: Record<string, unknown>) => ({
    ...payment,
    billing: (payment.billing as Record<string, unknown> | null) ?? null,
    person,
    quotaDetails: (payment.quotaDetails as unknown[]) ?? [],
  });
  const client = {
    person: { findUnique: vi.fn(async () => person) },
    associateQuota: {
      findMany: vi.fn(async (args?: { where?: { id?: unknown; paidAt?: unknown } }) => {
        if (args?.where?.paidAt) return [];
        if (args?.where?.id) return quotas;
        return [];
      }),
    },
    payment: {
      findFirst: vi.fn(async () => null),
      findUnique: vi.fn(async ({ where }: { where: { idempotencyKey?: string; id?: number } }) => {
        if (where.id != null) {
          const payment = payments.get(where.id);
          return payment ? includePayment(payment) : null;
        }
        const payment = [...payments.values()].find((item) => item.idempotencyKey === where.idempotencyKey);
        return payment ? includePayment(payment) : null;
      }),
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: number } }) => includePayment(payments.get(where.id)!)),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const payment = {
          id: 88,
          applicationId: null,
          personId: person.id,
          idempotencyKey: data.idempotencyKey,
          gateway: data.gateway,
          transactionId: data.transactionId ?? null,
          authorizationCode: null,
          responseCode: null,
          totalAmount: data.totalAmount,
          registrationAmount: data.registrationAmount,
          membershipFeeAmount: data.membershipFeeAmount,
          currency: data.currency,
          status: data.status,
          paymentDate: data.paymentDate ?? null,
          gatewayTransactionDate: data.gatewayTransactionDate ?? null,
          cardBrand: null,
          maskedCard: null,
          paymentChannel: data.paymentChannel,
          failureCode: null,
          failureReason: null,
          gatewayErrorCode: null,
          failureAt: null,
          actionCode: null,
          cardType: null,
          traceNumber: null,
          paymentMethod: data.paymentMethod ?? "UNKNOWN",
          paymentBrand: null,
          gatewayPayload: data.gatewayPayload,
          billing: data.billing && typeof data.billing === "object" && "create" in data.billing ? (data.billing as { create: unknown }).create : null,
          quotaDetails: quotas.map((quota, index) => ({
            id: index + 1,
            paymentId: 88,
            quotaId: quota.id,
            sourceKey: quota.sourceKey,
            concept: "CUOTA",
            quotaNumber: quota.quotaNumber,
            year: quota.year,
            currency: quota.currency,
            amount: quota.amount,
            membershipType: quota.membershipType,
            periodStart: quota.periodStart,
            periodEnd: quota.periodEnd,
            status: "PENDING",
            voucher: null,
            coveredAt: null,
          })),
        };
        payments.set(88, payment);
        return includePayment(payment);
      }),
      update: vi.fn(async ({ where, data }: { where: { id: number }; data: Record<string, unknown> }) => {
        const payment = payments.get(where.id);
        if (!payment) throw new Error("payment not found");
        Object.assign(payment, data);
        return includePayment(payment);
      }),
    },
    paymentQuotaDetail: {
      updateMany: vi.fn(async ({ where, data }: { where: { paymentId: number }; data: Record<string, unknown> }) => {
        const details = payments.get(where.paymentId)?.quotaDetails as Array<Record<string, unknown>> | undefined;
        if (details) for (const detail of details) Object.assign(detail, data);
        return { count: details?.length ?? 0 };
      }),
    },
    auditLog: { create: vi.fn(async () => ({ id: 1 })) },
    $transaction: vi.fn(async (fn: (tx: typeof client) => Promise<unknown>) => fn(client)),
  };
  const voucherRequests = {
    assertInstitutionalQuotaSupport: vi.fn(async () => undefined),
    create: vi.fn(async (..._args: unknown[]): Promise<Record<string, unknown>> => ({ request: { id: 5, voucher: 7001, lastErrorMessage: null }, outcome: "GENERATED", reconciledQuotas: 2 })),
  };
  const reservations = {
    reserve: vi.fn(async () => ({ ok: true, conflicts: [] })),
    release: vi.fn(async () => undefined),
    markUncertain: vi.fn(async () => undefined),
    markConfirmed: vi.fn(async () => undefined),
    listActiveGatewayOwnerRefs: vi.fn(async () => []),
  };
  const coverage = { apply: vi.fn(async () => ({ applied: 2, skipped: 0, ambiguous: 0, cardEligible: true, cardCreated: false })) };
  const eligibility = {
    evaluate: vi.fn(),
    assertCanPay: vi.fn(async () => ({ canPayAdvance: true, blockingDebts: [], classifications: [], payableQuotas: [] })),
  };
  const confirmationEmail = { sendIfNeeded: vi.fn(async () => undefined) };
  const facturacionNotification = { sendIfNeeded: vi.fn(async () => ({ sent: true })) };
  const service = new AssociateQuotaPaymentService({
    db: client as never,
    eligibility: eligibility as never,
    coverage: coverage as never,
    reservations: reservations as never,
    voucherRequests: voucherRequests as never,
    confirmationEmail: confirmationEmail as never,
    facturacionNotification: facturacionNotification as never,
    ...overrides,
  } as never);
  return { service, client, voucherRequests, reservations, coverage, eligibility, confirmationEmail, facturacionNotification, payments };
}

const input = {
  personId: 7,
  actorUserId: 1,
  idempotencyKey: "manual-quota-test-0001",
  quotaIds: [11, 12],
  method: PaymentMethod.BANK_TRANSFER,
  paidAt: new Date("2026-12-16T12:00:00Z"),
  reference: "REF-001",
  billing,
};

describe("AssociateQuotaPaymentService", () => {
  beforeEach(() => vi.unstubAllEnvs());

  it("incluye la cuota del año actual en la selección por defecto del preview", async () => {
    const { service, eligibility, client } = setup();
    const current = {
      quotaId: 11, sourceKey: quotas[0].sourceKey, concept: "CUOTA", exigible: true, year: 2026, quotaNumber: 1,
      currency: "S/", amount: "150.00", paidAmount: null, balanceAmount: null, accountingStatus: "PENDIENTE", financialStatus: "PENDIENTE",
      periodStart: "2026-01-01", periodEnd: "2026-12-31", blockingForAdvance: false, reason: "CURRENT_EXIGIBLE",
    };
    eligibility.evaluate = vi.fn()
      .mockResolvedValueOnce({ personId: 7, currentYear: 2026, checkedAt: new Date(), canPayAdvance: false, blockingDebts: [current], classifications: [current], payableQuotas: [] })
      .mockResolvedValueOnce({ personId: 7, currentYear: 2026, checkedAt: new Date(), canPayAdvance: true, blockingDebts: [], classifications: [current], payableQuotas: [current] });
    const preview = await service.preview(7);
    expect(eligibility.evaluate).toHaveBeenNthCalledWith(2, 7, expect.objectContaining({ targetYears: [2026] }));
    expect(preview.canPayAdvance).toBe(true);
    expect(preview.payableQuotas).toHaveLength(1);
    expect(preview.payableQuotas[0].year).toBe(2026);
    expect(client.person.findUnique).toHaveBeenCalled();
  });

  it("bloquea el pago manual preventivamente si falta tarifa oficial y no crea Payment", async () => {
    const { service, voucherRequests, client, reservations } = setup();
    voucherRequests.assertInstitutionalQuotaSupport.mockRejectedValue(new VoucherRequestError(
      "El SIE no tiene tarifa oficial disponible para la cuota 2028; el pago no puede procesarse hasta que se publique la tarifa institucional.",
      "SIE_TARIFF_UNAVAILABLE",
      409,
    ));
    await expect(service.registerManual(input)).rejects.toMatchObject({ code: "SIE_TARIFF_UNAVAILABLE", status: 409 });
    expect(client.payment.create).not.toHaveBeenCalled();
    expect(reservations.reserve).not.toHaveBeenCalled();
  });

  it("registra un único Payment y un único voucher PAGO_MANUAL para varias cuotas, con cobertura individual", async () => {
    const { service, voucherRequests, coverage, reservations, confirmationEmail, facturacionNotification, payments } = setup();
    const result = await service.registerManual(input);
    expect(result.outcome).toBe("COMPLETED");
    expect(result.voucher).toBe(7001);
    expect(result.lines.map((line) => line.year)).toEqual([2026, 2027]);
    expect(payments.size).toBe(1);
    expect(voucherRequests.create).toHaveBeenCalledWith(expect.objectContaining({
      personId: 7,
      operation: "PAGO_MANUAL",
      operationNumber: "MQP-manual-quota-test-0001",
      tipoPago: 1,
      reservationHeldExternally: true,
      selection: [{ concepto: "CUOTA", anno: 2026 }, { concepto: "CUOTA", anno: 2027 }],
    }), input.idempotencyKey);
    expect(coverage.apply).toHaveBeenCalledWith(expect.objectContaining({
      personId: 7,
      paymentId: 88,
      voucher: 7001,
      services: [expect.objectContaining({ concept: "CUOTA", anno: 2026 }), expect.objectContaining({ concept: "CUOTA", anno: 2027 })],
    }));
    expect(reservations.markConfirmed).toHaveBeenCalledWith("PAYMENT", input.idempotencyKey);
    const payment = payments.get(88) as { status: string; gatewayPayload: { moneyStatus: string; institutionalStatus: string; voucher: number } };
    expect(payment.status).toBe("PAID");
    expect(payment.gatewayPayload).toMatchObject({ moneyStatus: "RECEIVED", institutionalStatus: "COVERED", voucher: 7001 });
    // Notificaciones deshabilitadas por flag en este escenario.
    expect(confirmationEmail.sendIfNeeded).not.toHaveBeenCalled();
    expect(facturacionNotification.sendIfNeeded).not.toHaveBeenCalled();
  });

  it("mantiene el Payment PAID y recupera con el mismo NumeroOperacion sin duplicar pago ni voucher", async () => {
    const { service, voucherRequests, coverage, reservations, payments } = setup();
    voucherRequests.create.mockResolvedValueOnce({
      request: { id: 6, voucher: null, lastErrorMessage: "timeout SIE" },
      outcome: "RETRYABLE",
      reconciledQuotas: 0,
    });
    const first = await service.registerManual(input);
    expect(first.outcome).toBe("PENDING_RECOVERY");
    expect(payments.size).toBe(1);
    expect(coverage.apply).not.toHaveBeenCalled();
    const pending = payments.get(88) as { status: string; gatewayPayload: { moneyStatus: string; institutionalStatus: string } };
    expect(pending.status).toBe("PAID");
    expect(pending.gatewayPayload).toMatchObject({ moneyStatus: "RECEIVED", institutionalStatus: "PENDING" });
    expect(reservations.markUncertain).toHaveBeenCalled();

    voucherRequests.create.mockResolvedValueOnce({
      request: { id: 6, voucher: 7002, lastErrorMessage: null },
      outcome: "GENERATED",
      reconciledQuotas: 2,
    });
    const recovered = await service.recover(input.idempotencyKey);
    expect(recovered.outcome).toBe("COMPLETED");
    expect(recovered.voucher).toBe(7002);
    expect(payments.size).toBe(1);
    expect(voucherRequests.create).toHaveBeenCalledTimes(2);
    expect(voucherRequests.create.mock.calls[0][0]).toMatchObject({ operationNumber: "MQP-manual-quota-test-0001" });
    expect(voucherRequests.create.mock.calls[1][0]).toMatchObject({ operationNumber: "MQP-manual-quota-test-0001" });
    expect(coverage.apply).toHaveBeenCalledTimes(1);
  });
});
