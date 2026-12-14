import { ApplicationStatus, DocumentCategory, PaymentGateway, PaymentMethod, PaymentStatus } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  membershipApplication: { findUnique: vi.fn() },
  payment: { findFirst: vi.fn() },
  associateIntegration: { findUnique: vi.fn() },
  associateVoucherRequest: { findMany: vi.fn() },
  $transaction: vi.fn(),
};

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/modules/shared/Services/S3StorageService", () => ({
  S3StorageService: class {
    async uploadFile() { return "afiliaciones/applications/10/documents/voucher.pdf"; }
    async getPresignedUrl() { return "https://signed.example/voucher.pdf"; }
  },
}));

const { ManualPaymentError, ManualPaymentRegistrationService } = await import("../Services/ManualPaymentRegistrationService");

const amounts = { resolve: vi.fn().mockResolvedValue({ registrationAmount: 150, membershipFeeAmount: 150, totalAmount: 300, currency: "PEN" }) };
const repository = { findActivePaymentIntegrationSource: vi.fn().mockResolvedValue(null) };
const calculator = { recalculate: vi.fn().mockResolvedValue(ApplicationStatus.COMPLETED) };
const integration = { prepareActivePayment: vi.fn(), prepareManualPayment: vi.fn(), processAfterCommit: vi.fn() };
const provisioning = { provisionCompletedApplication: vi.fn().mockResolvedValue({ activationRequired: true }) };
const confirmationEmail = { sendIfNeeded: vi.fn().mockResolvedValue(undefined) };
const storage = {
  uploadFile: vi.fn().mockResolvedValue("afiliaciones/applications/10/documents/voucher.pdf"),
  getPresignedUrl: vi.fn().mockResolvedValue("https://signed.example/voucher.pdf?sig=abc"),
};
const coverage = { apply: vi.fn().mockResolvedValue({ applied: 2, skipped: 0, ambiguous: 0, cardEligible: true, cardCreated: true }), ensurePendingInscription: vi.fn().mockResolvedValue(undefined) };

const tx = {
  payment: { create: vi.fn().mockResolvedValue({ id: 99 }) },
  billing: { create: vi.fn().mockResolvedValue({ id: 55 }) },
  applicationDocument: { create: vi.fn().mockResolvedValue({ id: "doc-1" }) },
  auditLog: { create: vi.fn().mockResolvedValue({ id: 1 }) },
};

const service = () => new ManualPaymentRegistrationService(
  amounts as never,
  repository as never,
  calculator as never,
  integration as never,
  provisioning as never,
  confirmationEmail as never,
  storage as never,
  { sendIfNeeded: vi.fn().mockResolvedValue({ sent: true }) } as never,
  coverage as never,
);

const input = {
  applicationId: 10,
  actorUserId: 7,
  method: PaymentMethod.BANK_TRANSFER,
  reference: "OP-123456",
  comment: "Pago en banco",
  paidAt: new Date("2026-11-20T12:00:00.000Z"),
  proof: { buffer: Buffer.from("%PDF-1.4"), fileName: "voucher.pdf", mimeType: "application/pdf", sizeBytes: 8 },
};

describe("ManualPaymentRegistrationService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.$transaction.mockImplementation(async (callback: (client: typeof tx) => unknown) => callback(tx));
    prismaMock.payment.findFirst.mockResolvedValue(null);
    prismaMock.associateIntegration.findUnique.mockResolvedValue(null);
    prismaMock.associateVoucherRequest.findMany.mockResolvedValue([]);
    prismaMock.membershipApplication.findUnique.mockResolvedValue({
      id: 10,
      status: ApplicationStatus.READY_FOR_PAYMENT,
      deletedAt: null,
      documentType: "DNI",
      documentNumber: "45123499",
      email: "postulante@example.com",
      personId: 5,
      person: {
        firstName: "Enrique",
        paternalLastName: "Lazo",
        maternalLastName: "Quevedo",
        addresses: [{ street: "Av. Brasil 123", isPrimary: true, countryId: 1 }],
      },
    });
  });

  it("registra un pago manual, completa el expediente y envía correos", async () => {
    const result = await service().register(input);

    expect(result.paymentId).toBe(99);
    expect(result.applicationStatus).toBe(ApplicationStatus.COMPLETED);
    expect(tx.payment.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: PaymentStatus.PAID,
        gateway: PaymentGateway.BANK_TRANSFER,
        paymentMethod: PaymentMethod.BANK_TRANSFER,
        transactionId: "OP-123456",
      }),
    }));
    expect(tx.applicationDocument.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ category: DocumentCategory.PAYMENT_VOUCHER, fileName: "voucher.pdf" }),
    }));
    expect(tx.billing.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        paymentId: 99,
        receiptType: "BOLETA",
        documentType: "DNI",
        taxId: "45123499",
        businessName: "Enrique Lazo Quevedo",
        billingAddress: "Av. Brasil 123",
        billingEmail: "postulante@example.com",
        countryId: 1,
      }),
    }));
    expect(calculator.recalculate).toHaveBeenCalled();
    expect(provisioning.provisionCompletedApplication).toHaveBeenCalledWith(10);
    expect(confirmationEmail.sendIfNeeded).toHaveBeenCalledWith(99);
  });

  it("clasifica el pago manual como PAGO_MANUAL (solo voucher, sin comprobante inmediato)", async () => {
    const source = { applicationId: 10 };
    repository.findActivePaymentIntegrationSource.mockResolvedValueOnce(source);
    integration.prepareManualPayment.mockResolvedValueOnce({ id: 77 });

    const result = await service().register(input);

    expect(storage.getPresignedUrl).toHaveBeenCalledWith("afiliaciones/applications/10/documents/voucher.pdf", ["afiliaciones/applications/10/documents"], [], 604800);
    expect(integration.prepareManualPayment).toHaveBeenCalledWith(source, expect.anything(), { fileName: "voucher.pdf", content: input.proof.buffer, url: "https://signed.example/voucher.pdf?sig=abc" });
    expect(integration.prepareActivePayment).not.toHaveBeenCalled();
    expect(integration.processAfterCommit).toHaveBeenCalledWith(77);
    expect(result.applicationStatus).toBe(ApplicationStatus.COMPLETED);
  });

  it("persiste la facturación seleccionada antes del envío (factura RUC)", async () => {
    await service().register({
      ...input,
      billing: { tipoDocumento: "RUC", numeroDocumento: "20107972090", razonSocial: "EMPRESA X", direccionFiscal: "Av. Principal 100", responsable: "Rosa", emailFacturacion: "pagos@x.com" },
    });

    expect(tx.billing.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ receiptType: "FACTURA", documentType: "RUC", taxId: "20107972090", businessName: "EMPRESA X" }),
    }));
  });

  it("rechaza comprobantes fuera del contrato SIE (WEBP o más de 5 MB)", async () => {
    const webp = { ...input, proof: { buffer: Buffer.from("RIFF\u0000\u0000\u0000\u0000WEBP"), fileName: "voucher.webp", mimeType: "image/webp", sizeBytes: 12 } };
    await expect(service().register(webp)).rejects.toMatchObject({ status: 415 });
    const big = { ...input, proof: { ...input.proof, sizeBytes: 5 * 1024 * 1024 + 1 } };
    await expect(service().register(big)).rejects.toMatchObject({ status: 413 });
    expect(storage.uploadFile).not.toHaveBeenCalled();
  });

  it("rechaza expedientes que no están aptos para pago", async () => {
    prismaMock.membershipApplication.findUnique.mockResolvedValue({ id: 10, status: ApplicationStatus.PENDING, deletedAt: null });

    await expect(service().register(input)).rejects.toMatchObject({ status: 409 });
    expect(storage.uploadFile).not.toHaveBeenCalled();
  });

  it("si SIE falla solo crea la inscripcion pendiente y no aplica cobertura/cuota", async () => {
    prismaMock.associateIntegration.findUnique.mockResolvedValueOnce({
      status: "FAILED",
      operation: null,
      externalVoucher: null,
      externalCuotas: null,
      requestPayloadSnapshot: {
        Operacion: "PAGO_MANUAL",
        servicios: [
          { concepto: "INSCRIPCION", anno: 2026, monto: 150, moneda: "S/", cortesia: false },
          { concepto: "CUOTA", anno: 2026, monto: 150, moneda: "S/", cortesia: false },
        ],
      },
    });

    await service().register(input);

    expect(coverage.ensurePendingInscription).toHaveBeenCalledWith(expect.objectContaining({
      voucher: null,
      services: expect.any(Array),
    }));
    expect(coverage.apply).not.toHaveBeenCalled();
  });

  it("si SIE sincroniza aplica cobertura con voucher y cuotas", async () => {
    prismaMock.associateIntegration.findUnique.mockResolvedValueOnce({
      status: "SYNCED",
      operation: "PAGO_MANUAL",
      externalVoucher: 390582,
      externalCuotas: [
        { concepto: "INSCRIPCION", anno: 2026, monto: 150, moneda: "S/" },
        { concepto: "CUOTA", anno: 2026, monto: 150, moneda: "S/", fechaInicio: "2026-12-14", fechaFin: "2027-12-13" },
      ],
      requestPayloadSnapshot: { Operacion: "PAGO_MANUAL" },
    });

    await service().register(input);

    expect(coverage.apply).toHaveBeenCalledWith(expect.objectContaining({ voucher: 390582 }));
    expect(coverage.ensurePendingInscription).not.toHaveBeenCalled();
  });

  it("no permite registrar un segundo pago al mismo expediente", async () => {
    prismaMock.payment.findFirst.mockResolvedValueOnce({ id: 88 });

    await expect(service().register(input)).rejects.toBeInstanceOf(ManualPaymentError);
    expect(tx.payment.create).not.toHaveBeenCalled();
  });
});
