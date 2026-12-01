import { Currency, PaymentGateway, PaymentMethod, PaymentStatus, Prisma, type PrismaClient } from "@prisma/client";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyRestoreReference: vi.fn(),
  findPaymentConfirmationDetails: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "restore-session" }) }),
}));
vi.mock("@/modules/afiliaciones/payments/Services/PaymentAuthorizationService", () => ({
  paymentAuthorizationService: {
    restoreCookieName: "iimp_payment_restore",
    verifyRestoreReference: mocks.verifyRestoreReference,
  },
}));
vi.mock("@/modules/afiliaciones/payments/Repositories/PaymentRepository", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/afiliaciones/payments/Repositories/PaymentRepository")>();
  return {
    ...actual,
    PaymentRepository: class extends actual.PaymentRepository {
      findPaymentConfirmationDetails = mocks.findPaymentConfirmationDetails;
    },
  };
});
vi.mock("canvas-confetti", () => ({ default: vi.fn() }));
vi.mock("next/image", () => ({ default: (props: { alt: string }) => <span aria-label={props.alt} /> }));

import { GET } from "@/app/api/payments/restore/route";
import type { NiubizAuthorizationResponse } from "../DTOs/Niubiz/NiubizAuthorization.dto";
import { NiubizResponseMapper } from "../Services/Niubiz/NiubizResponseMapper";
import { PaymentRepository } from "../Repositories/PaymentRepository";
import { PaymentConfirmationEmailService } from "../Services/PaymentConfirmationEmailService";
import type { ApplicationStatusData } from "../../consulta/Models/ApplicationStatus";
import { StatusCompleted } from "../../consulta/Components/StatusCompleted";

const YAPE_ID_FICTICIO = "900000000";
const MASKED_CARD_FICTICIO = "455788******3051";

const YAPE_FIXTURE: NiubizAuthorizationResponse = {
  order: {
    amount: 300,
    currency: "PEN",
    authorizationCode: "000123",
    actionCode: "000",
    transactionId: "2609031522210001",
    transactionDate: "260903152221",
  },
  dataMap: {
    STATUS: "Authorized",
    ACTION_CODE: "000",
    ACTION_DESCRIPTION: "Aprobado y completado con exito",
    YAPE_ID: YAPE_ID_FICTICIO,
    BRAND: "visa",
    CARD_TYPE: "D",
    CARD: MASKED_CARD_FICTICIO,
  },
};

const mapper = new NiubizResponseMapper();

const restorePayment = {
  id: 99,
  applicationId: 42,
  status: "PAID" as const,
  totalAmount: 300,
  registrationAmount: 150,
  membershipFeeAmount: 150,
  currency: "PEN" as const,
  gateway: "NIUBIZ" as const,
  transactionId: "2609031522210001",
  authorizationCode: "000123",
  paymentDate: new Date("2026-09-03T15:22:21Z"),
  gatewayTransactionDate: new Date("2026-09-03T15:22:21Z"),
  cardBrand: "visa",
  maskedCard: MASKED_CARD_FICTICIO,
  cardType: "D",
  paymentChannel: "web",
  paymentMethod: "WALLET" as const,
  paymentBrand: "YAPE",
  traceNumber: "000001",
  billing: null,
  application: {
    id: 42,
    status: "COMPLETED",
    applicationCode: "APP-42",
    trackingCode: "track-42",
    draftData: { personalInformation: { firstName: "Ana" } },
    email: "ana@example.com",
    phone: "999999999",
    documentType: "DNI",
    documentNumber: "12345678",
    affiliateType: "ACTIVE",
    submittedAt: new Date("2026-09-03T15:22:21Z"),
    createdAt: new Date("2026-09-03T15:22:21Z"),
    person: { firstName: "Ana", paternalLastName: "Pérez", maternalLastName: null },
  },
};

const emailDetails = {
  id: 99,
  applicationId: 42,
  totalAmount: 300,
  registrationAmount: 150,
  membershipFeeAmount: 150,
  currency: "PEN" as const,
  gateway: PaymentGateway.NIUBIZ,
  status: PaymentStatus.PAID,
  transactionId: "2609031522210001",
  authorizationCode: "000123",
  paymentDate: new Date("2026-09-03T15:22:21Z"),
  gatewayTransactionDate: new Date("2026-09-03T15:22:21Z"),
  cardBrand: "visa",
  maskedCard: MASKED_CARD_FICTICIO,
  cardType: "D",
  paymentChannel: "web",
  paymentMethod: "WALLET" as const,
  paymentBrand: "YAPE" as const,
  traceNumber: "000001",
  application: {
    status: "COMPLETED",
    applicationCode: "EXP-99",
    trackingCode: "TRACK-99",
    draftData: { personalInformation: { birthDate: "1990-01-01" } },
    email: "ana@example.com",
    phone: "999999999",
    documentType: "DNI",
    documentNumber: "12345678",
    affiliateType: "ACTIVE",
    submittedAt: new Date("2026-09-03T15:22:21Z"),
    createdAt: new Date("2026-09-03T15:22:21Z"),
    person: { firstName: "Ana", paternalLastName: "Pérez", maternalLastName: null },
  },
  billing: {
    taxId: "20123456789",
    businessName: "Empresa SAC",
    billingAddress: "Av. Prueba 123",
    billingEmail: "billing@example.com",
    invoice: null,
  },
};

describe("OFFLINE YAPE NIUBIZ AUTHORIZATION (P0)", () => {
  it("2. NiubizResponseMapper.mapAuthorization clasifica la autorización Yape como WALLET/YAPE (no CARD) y no persiste el YAPE_ID crudo", () => {
    const result = mapper.mapAuthorization(YAPE_FIXTURE, "web", 200);

    expect(result.status).toBe(PaymentStatus.PAID);
    expect(result.responseCode).toBe("000");
    expect(result.actionCode).toBe("000");
    expect(result.paymentMethod).toBe(PaymentMethod.WALLET);
    expect(result.paymentBrand).toBe("YAPE");
    expect(result.paymentMethod).not.toBe(PaymentMethod.CARD);

    expect(result.gatewayAmount).toBe(300);
    expect(result.gatewayCurrency).toBe("PEN");
    expect(result.authorizationCode).toBe("000123");
    expect(result.cardBrand).toBe("visa");
    expect(result.cardType).toBe("D");
    expect(result.maskedCard).toBe(MASKED_CARD_FICTICIO);

    const payload = result.gatewayPayload as Record<string, unknown> | undefined;
    expect(payload).toBeDefined();
    expect(JSON.stringify(payload)).not.toContain("YAPE_ID");
    expect(JSON.stringify(payload)).not.toContain(YAPE_ID_FICTICIO);
  });

  it("3. PaymentRepository persiste payment_method=WALLET y payment_brand=YAPE sin el YAPE_ID crudo", async () => {
    const update = vi.fn().mockResolvedValue({
      id: 99,
      applicationId: 42,
      totalAmount: new Prisma.Decimal(300),
      currency: Currency.PEN,
      gateway: PaymentGateway.NIUBIZ,
      status: PaymentStatus.PAID,
    });
    const repository = new PaymentRepository({ payment: { update } } as unknown as PrismaClient);

    const result = mapper.mapAuthorization(YAPE_FIXTURE, "web", 200);
    await repository.updatePaymentResult(99, result);

    expect(update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        paymentMethod: PaymentMethod.WALLET,
        paymentBrand: "YAPE",
      }),
    }));
    const serialized = JSON.stringify(update.mock.calls[0]?.[0]);
    expect(serialized).not.toContain(YAPE_ID_FICTICIO);
    expect(serialized).not.toContain("YAPE_ID");
  });

  describe("4. Restore", () => {
    beforeEach(() => {
      vi.clearAllMocks();
      mocks.verifyRestoreReference.mockReturnValue({ paymentId: 99, applicationId: 42 });
      mocks.findPaymentConfirmationDetails.mockResolvedValue(restorePayment);
    });

    it("restaura paymentMethod=WALLET y paymentBrand=YAPE", async () => {
      const response = await GET(new Request("http://localhost/api/payments/restore?payment_restore=reference"));
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.application.completedPayment.paymentMethod).toBe("WALLET");
      expect(body.application.completedPayment.paymentBrand).toBe("YAPE");
      expect(body.payment.paymentMethod).toBe("WALLET");
      expect(body.payment.paymentBrand).toBe("YAPE");
    });
  });

  it("5. StatusCompleted muestra Yape y proveedor/canal Niubiz, sin metadata de tarjeta", () => {
    const data = {
      status: "COMPLETED",
      affiliateType: "ACTIVE",
      applicationCode: "EXP-99",
      applicantName: "Ana Pérez",
      draftData: { personalInformation: { documentNumber: "12345678", email: "ana@example.com" } },
      completedPayment: {
        id: 99,
        status: "PAID" as const,
        amount: 300,
        registrationAmount: 150,
        membershipFeeAmount: 150,
        currency: "PEN",
        gateway: "NIUBIZ",
        transactionId: "2609031522210001",
        paymentChannel: "web",
        cardBrand: "visa",
        cardType: "D",
        maskedCard: MASKED_CARD_FICTICIO,
        paymentMethod: "WALLET" as const,
        paymentBrand: "YAPE" as const,
      },
    } as ApplicationStatusData;

    const markup = renderToStaticMarkup(<StatusCompleted data={data} onFinish={vi.fn()} />);

    expect(markup).toContain("Método de pago");
    expect(markup).toContain("Yape");
    expect(markup).toContain("Proveedor / canal");
    expect(markup).toContain("NIUBIZ");
    expect(markup).not.toContain("Marca");
    expect(markup).not.toContain("Débito");
    expect(markup).not.toContain(MASKED_CARD_FICTICIO);
    expect(markup).not.toMatch(/>visa</);
  });

  it("6. PaymentConfirmationEmailService muestra Yape sin metadata de tarjeta", async () => {
    const repository = { findPaymentConfirmationDetails: vi.fn().mockResolvedValue(emailDetails), markConfirmationEmailSent: vi.fn().mockResolvedValue(true) };
    const mailService = { sendMail: vi.fn().mockResolvedValue(undefined) };
    const settings = { getPaymentConfirmationEmailSettings: vi.fn().mockResolvedValue({ enabled: true, subject: "Asunto de prueba" }) };

    await new PaymentConfirmationEmailService(repository, mailService as never, settings as never).sendIfNeeded(emailDetails.id);

    const html = mailService.sendMail.mock.calls[0][0].html as string;
    expect(html).toContain("Método de pago");
    expect(html).toContain("Yape");
    expect(html).not.toContain("Marca de tarjeta");
    expect(html).not.toContain("Tipo de tarjeta");
    expect(html).not.toContain("Tarjeta enmascarada");
    expect(html).not.toContain("Débito");
    expect(html).not.toContain("visa");
    expect(html).not.toContain(MASKED_CARD_FICTICIO);
  });

  it("7. Control negativo: sin YAPE_ID no se infiere CARD (UNKNOWN / null)", () => {
    const negative: NiubizAuthorizationResponse = {
      STATUS: "Authorized",
      dataMap: {
        ACTION_CODE: "000",
        ACTION_DESCRIPTION: "Aprobado y completado con exito",
        BRAND: "visa",
        CARD_TYPE: "D",
        CARD: MASKED_CARD_FICTICIO,
      },
    };

    const result = mapper.mapAuthorization(negative, "web", 200);

    expect(result.paymentMethod).toBe(PaymentMethod.UNKNOWN);
    expect(result.paymentMethod).not.toBe(PaymentMethod.CARD);
    expect(result.paymentBrand ?? null).toBeNull();
  });
});
