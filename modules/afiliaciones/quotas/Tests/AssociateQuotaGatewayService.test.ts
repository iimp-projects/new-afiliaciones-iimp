import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { VoucherRequestError } from "@/modules/afiliaciones/vouchers/Models/VoucherRequest";
import { AssociateQuotaGatewayService, QuotaGatewayError } from "../Services/AssociateQuotaGatewayService";

const authMocks = vi.hoisted(() => ({
  createCallbackReference: vi.fn(async () => "signed-callback-reference"),
  verifyCallbackReference: vi.fn(),
  consumeCallbackReference: vi.fn(async () => ({ paymentId: 88, applicationId: null, personId: 7 })),
  createRestoreReference: vi.fn(),
  restoreCookieName: "iimp_payment_restore",
}));

vi.mock("@/modules/afiliaciones/payments/Services/PaymentAuthorizationService", () => ({
  paymentAuthorizationService: authMocks,
}));
vi.mock("@/modules/afiliaciones/payments/Config/PaymentConfig", () => ({
  paymentConfig: { authorizationTtlSeconds: 600, niubiz: {}, environment: "TEST" },
}));

const person = {
  id: 7,
  documentType: "DNI",
  documentNumber: "12345678",
  firstName: "Ana",
  paternalLastName: "Perez",
  maternalLastName: "Lopez",
  gender: "FEMALE",
  createdAt: new Date("2025-01-01T00:00:00Z"),
  addresses: [{ street: "Av. Prueba 123", countryId: 1, district: { name: "Lima", province: { department: { name: "Lima" } } }, country: { isoCode: "PE" } }],
  contacts: [{ email: "ana@example.com", phoneNumber: "999888777" }],
  sieAssociateRecords: [{ sourceType: "A", externalCode: "00212" }],
};

const quotas = [
  { id: 11, personId: 7, sourceKey: "AFILIACIONES|7|CUOTA|2026|1", concept: "CUOTA", quotaNumber: 1, year: 2026, currency: "S/", amount: new Prisma.Decimal("150.00"), accountingStatus: "PENDIENTE", financialStatus: "PENDIENTE", membershipType: "A", periodStart: new Date("2026-01-01"), periodEnd: new Date("2026-12-31"), paidAmount: null, balanceAmount: null, isPresentInLastSuccessfulSync: true },
  { id: 12, personId: 7, sourceKey: "AFILIACIONES|7|CUOTA|2027|1", concept: "CUOTA", quotaNumber: 1, year: 2027, currency: "S/", amount: new Prisma.Decimal("150.00"), accountingStatus: "PENDIENTE", financialStatus: "PENDIENTE", membershipType: "A", periodStart: new Date("2027-01-01"), periodEnd: new Date("2027-12-31"), paidAmount: null, balanceAmount: null, isPresentInLastSuccessfulSync: true },
];

const checkout = {
  sessionToken: "session-token",
  merchantId: "merchant",
  purchaseNumber: "88",
  amount: 300,
  currency: "PEN",
  checkoutUrl: "https://sandbox.example/checkout.js",
  callbackUrl: "https://qa.example/api/payments/niubiz/callback?purchaseNumber=88",
  expirationMinutes: 10,
  timeoutUrl: "https://qa.example/intranet/consultar",
  merchantName: "IIMP",
  formButtonColor: "#C5A059",
};

function setup(overrides: Record<string, unknown> = {}) {
  const payments = new Map<number, Record<string, unknown>>();
  let seq = 88;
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
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const id = seq++;
        const payment = {
          id,
          applicationId: null,
          personId: person.id,
          idempotencyKey: data.idempotencyKey,
          gateway: data.gateway,
          transactionId: null,
          authorizationCode: null,
          responseCode: null,
          totalAmount: data.totalAmount,
          registrationAmount: data.registrationAmount,
          membershipFeeAmount: data.membershipFeeAmount,
          currency: data.currency,
          status: data.status,
          paymentDate: null,
          gatewayTransactionDate: null,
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
          paymentMethod: "UNKNOWN",
          paymentBrand: null,
          gatewayPayload: data.gatewayPayload,
          billing: data.billing && typeof data.billing === "object" && "create" in data.billing ? (data.billing as { create: unknown }).create : null,
          quotaDetails: quotas.map((quota, index) => ({
            id: index + 1,
            paymentId: id,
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
        payments.set(id, payment);
        return includePayment(payment);
      }),
      update: vi.fn(async ({ where, data }: { where: { id: number }; data: Record<string, unknown> }) => {
        const payment = payments.get(where.id);
        if (!payment) throw new Error("payment not found");
        Object.assign(payment, data);
        return includePayment(payment);
      }),
      updateMany: vi.fn(async ({ where, data }: { where: { id: number; status?: string }; data: Record<string, unknown> }) => {
        const payment = payments.get(where.id);
        if (!payment || (where.status && payment.status !== where.status)) return { count: 0 };
        Object.assign(payment, data);
        return { count: 1 };
      }),
      findUnique: vi.fn(async ({ where }: { where: { id: number } }) => {
        const payment = payments.get(where.id);
        return payment ? includePayment(payment) : null;
      }),
    },
    paymentQuotaDetail: {
      updateMany: vi.fn(async ({ where, data }: { where: { paymentId: number }; data: Record<string, unknown> }) => {
        const payment = payments.get(where.paymentId);
        const details = payment?.quotaDetails as Array<Record<string, unknown>> | undefined;
        if (details) for (const detail of details) Object.assign(detail, data);
        return { count: details?.length ?? 0 };
      }),
    },
    auditLog: { create: vi.fn(async () => ({ id: 1 })) },
    $transaction: vi.fn(async (fn: (tx: typeof client) => Promise<unknown>) => fn(client)),
  };
  const provider = {
    gateway: "NIUBIZ",
    assertReady: vi.fn(),
    initiate: vi.fn(async () => ({ status: "PENDING", checkout })),
    authorize: vi.fn(),
  };
  const voucherRequests = {
    assertInstitutionalQuotaSupport: vi.fn(async () => undefined),
    create: vi.fn(),
  };
  const reservations = {
    reserve: vi.fn(async () => ({ ok: true, conflicts: [] })),
    release: vi.fn(async () => undefined),
    markUncertain: vi.fn(async () => undefined),
    markConfirmed: vi.fn(async () => undefined),
    listActiveGatewayOwnerRefs: vi.fn(async () => []),
  };
  const coverage = { apply: vi.fn(async () => ({ applied: 2, skipped: 0, ambiguous: 0, cardEligible: true, cardCreated: false })) };
  const eligibility = { assertCanPay: vi.fn(async () => ({ canPayAdvance: true, blockingDebts: [], classifications: [], payableQuotas: [] })) };
  const institutional = vi.fn(async () => ({ voucher: 5551, mode: "SIE", reference: "ingreso-1" }));
  const confirmationEmail = { sendIfNeeded: vi.fn(async () => undefined) };
  const service = new AssociateQuotaGatewayService({
    db: client as never,
    provider: provider as never,
    eligibility: eligibility as never,
    coverage: coverage as never,
    reservations: reservations as never,
    voucherRequests: voucherRequests as never,
    institutional: institutional as never,
    confirmationEmail: confirmationEmail as never,
    ...overrides,
  } as never);
  return { service, client, provider, voucherRequests, reservations, coverage, eligibility, institutional, confirmationEmail, payments };
}

const billing = {
  tipoDocumento: "DNI",
  numeroDocumento: "12345678",
  razonSocial: "Ana Perez Lopez",
  direccionFiscal: "Av. Prueba 123",
  responsable: "Ana Perez Lopez",
  emailFacturacion: "ana@example.com",
};

const initiateInput = {
  personId: 7,
  idempotencyKey: "quota-gw-test-0001",
  quotaIds: [11, 12],
  billing,
  returnPath: "/intranet/consultar" as const,
};

describe("AssociateQuotaGatewayService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authMocks.createCallbackReference.mockResolvedValue("signed-callback-reference");
    authMocks.consumeCallbackReference.mockResolvedValue({ paymentId: 88, applicationId: null, personId: 7 });
  });

  it("bloquea la creación de la orden antes de cobrar cuando falta tarifa oficial del ejercicio", async () => {
    const { service, provider, voucherRequests, client } = setup();
    voucherRequests.assertInstitutionalQuotaSupport.mockRejectedValue(new VoucherRequestError(
      "El SIE no tiene tarifa oficial disponible para la cuota 2028; el pago no puede procesarse hasta que se publique la tarifa institucional.",
      "SIE_TARIFF_UNAVAILABLE",
      409,
    ));
    await expect(service.initiate(initiateInput)).rejects.toMatchObject({ code: "SIE_TARIFF_UNAVAILABLE", status: 409 });
    expect(provider.initiate).not.toHaveBeenCalled();
    expect(client.payment.create).not.toHaveBeenCalled();
  });

  it("inicia GATEWAY_QUOTA con Niubiz y firma el callback existente con personId y returnPath", async () => {
    const { service, provider, payments } = setup();
    const result = await service.initiate(initiateInput);
    expect(result.outcome).toBe("PENDING");
    expect(provider.initiate).toHaveBeenCalledWith(expect.objectContaining({ applicationId: null, amount: 300, currency: "PEN", customer: expect.objectContaining({ personId: 7 }) }));
    expect(authMocks.createCallbackReference).toHaveBeenCalledWith(88, null, 600, { personId: 7, returnPath: "/intranet/consultar" });
    expect((result.checkout as { callbackUrl: string }).callbackUrl).toContain("payment_callback=signed-callback-reference");
    const stored = payments.get(88) as { gatewayPayload: { checkout: { callbackUrl: string } } };
    expect(stored.gatewayPayload.checkout.callbackUrl).toContain("payment_callback=signed-callback-reference");
  });

  it("autoriza por el callback existente, emite un solo voucher PAGO_PASARELA y aplica cobertura al pago confirmado", async () => {
    const { service, provider, institutional, coverage, reservations, payments } = setup();
    await service.initiate(initiateInput);
    provider.authorize.mockResolvedValue({
      result: {
        status: "PAID",
        transactionId: "tx-88",
        authorizationCode: "auth-88",
        responseCode: "00",
        gatewayTransactionDate: new Date("2026-12-16T12:00:00Z"),
        paymentMethod: "CARD",
        paymentBrand: "VISA",
        gatewayAmount: 300,
        gatewayCurrency: "PEN",
        gatewayPurchaseNumber: "88",
      },
    });
    authMocks.verifyCallbackReference.mockResolvedValue({ paymentId: 88, applicationId: null, personId: 7, returnPath: "/intranet/consultar", purpose: "payment_callback", jti: "jti-88", expiresAt: Date.now() + 60_000 });

    const { result } = await service.authorizeFromCallback("signed-callback-reference", "token", "web");
    expect(result.outcome).toBe("PAID");
    expect(result.voucher).toBe(5551);
    expect(institutional).toHaveBeenCalledTimes(1);
    expect(coverage.apply).toHaveBeenCalledWith(expect.objectContaining({ personId: 7, paymentId: 88, voucher: 5551 }));
    expect(reservations.markConfirmed).toHaveBeenCalledWith("PAYMENT", "88");
    expect(authMocks.consumeCallbackReference).toHaveBeenCalledWith("signed-callback-reference");
    const payment = payments.get(88) as { status: string; gatewayPayload: { moneyStatus: string; institutionalStatus: string; voucher: number } };
    expect(payment.status).toBe("PAID");
    expect(payment.gatewayPayload).toMatchObject({ moneyStatus: "CONFIRMED", institutionalStatus: "COVERED", voucher: 5551 });

    const recovered = await service.recoverApprovedById(88);
    expect(recovered.outcome).toBe("PAID");
    expect(recovered.voucher).toBe(5551);
    expect(institutional).toHaveBeenCalledTimes(1);
    expect(coverage.apply).toHaveBeenCalledTimes(1);
  });

  it("conserva el Payment PAID si SIE rechaza tras el cobro y recupera sin volver a cobrar ni duplicar voucher", async () => {
    const { service, provider, institutional, coverage, payments } = setup();
    await service.initiate(initiateInput);
    provider.authorize.mockResolvedValue({
      result: {
        status: "PAID",
        transactionId: "tx-89",
        authorizationCode: "auth-89",
        responseCode: "00",
        gatewayTransactionDate: new Date("2026-12-16T12:00:00Z"),
        paymentMethod: "CARD",
        paymentBrand: "VISA",
        gatewayAmount: 300,
        gatewayCurrency: "PEN",
        gatewayPurchaseNumber: "88",
      },
    });
    authMocks.verifyCallbackReference.mockResolvedValue({ paymentId: 88, applicationId: null, personId: 7, returnPath: "/intranet/consultar", purpose: "payment_callback", jti: "jti-89", expiresAt: Date.now() + 60_000 });
    institutional.mockRejectedValueOnce(new QuotaGatewayError("No hay tarifa oficial para el anno 2028", "SIE_TARIFF_UNAVAILABLE", 409));

    const { result } = await service.authorizeFromCallback("signed-callback-reference", "token", "web");
    expect(result.outcome).toBe("PENDING_RECOVERY");
    expect(provider.authorize).toHaveBeenCalledTimes(1);
    expect(coverage.apply).not.toHaveBeenCalled();
    const pending = payments.get(88) as { status: string; gatewayPayload: { moneyStatus: string; institutionalStatus: string } };
    expect(pending.status).toBe("PAID");
    expect(pending.gatewayPayload).toMatchObject({ moneyStatus: "CONFIRMED", institutionalStatus: "RESTRICTED_SIE_TARIFF" });

    const recovered = await service.recoverApprovedById(88);
    expect(recovered.outcome).toBe("PAID");
    expect(recovered.voucher).toBe(5551);
    expect(provider.authorize).toHaveBeenCalledTimes(1);
    expect(institutional).toHaveBeenCalledTimes(2);
    expect(coverage.apply).toHaveBeenCalledTimes(1);
    const finalPayment = payments.get(88) as { status: string; gatewayPayload: { institutionalStatus: string } };
    expect(finalPayment.status).toBe("PAID");
    expect(finalPayment.gatewayPayload.institutionalStatus).toBe("COVERED");
  });
});
