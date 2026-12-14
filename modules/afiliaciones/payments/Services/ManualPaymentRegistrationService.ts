import { ApplicationStatus, BillingDocumentType, BillingReceiptType, BillingVerificationSource, BillingVerificationStatus, Currency, DocumentCategory, DocumentType, PaymentGateway, PaymentMethod, PaymentStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { S3StorageService } from "@/modules/shared/Services/S3StorageService";
import { ApplicationStatusCalculatorService } from "@/modules/afiliaciones/postulacion/Services/ApplicationStatusCalculatorService";
import { AssociatesIntegrationService } from "@/modules/afiliaciones/associates-integration/Services/AssociatesIntegrationService";
import { billingDataSchema, type BillingDataInput } from "../DTOs/billing.schema";
import { FacturacionNotificationService } from "./FacturacionNotificationService";
import { ManualPaymentCoverageService, type CoverageServiceLine } from "./ManualPaymentCoverageService";
import { AssociateProvisioningService } from "@/modules/afiliaciones/asociados/Services/AssociateProvisioningService";
import { institutionalIncorporationCodeCoordinator } from "@/modules/afiliaciones/asociados/Services/InstitutionalIncorporationCodeCoordinator";
import { PaymentRepository } from "../Repositories/PaymentRepository";
import { PaymentConfirmationEmailService } from "./PaymentConfirmationEmailService";
import { PaymentAmountResolver } from "./PaymentAmountResolver";
import { getMembershipYear } from "@/modules/afiliaciones/associates-integration/Utils/MembershipYear";

const MAX_BYTES = 5 * 1024 * 1024;
const SIE_PROOF_REFERENCE_TTL_SECONDS = 7 * 24 * 60 * 60;
const ALLOWED_TYPES = ["application/pdf", "image/jpeg", "image/png"];
const ALLOWED_METHODS: PaymentMethod[] = [PaymentMethod.BANK_TRANSFER, PaymentMethod.CASH, PaymentMethod.UNKNOWN];

function matchesDeclaredType(buffer: Buffer, mimeType: string): boolean {
  if (mimeType === "application/pdf") return buffer.subarray(0, 5).toString("ascii") === "%PDF-";
  if (mimeType === "image/jpeg") return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (mimeType === "image/png") return buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return false;
}

export class ManualPaymentError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export interface ManualPaymentProof {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface RegisterManualPaymentInput {
  applicationId: number;
  actorUserId: number;
  method: PaymentMethod;
  reference: string;
  comment: string | null;
  paidAt: Date;
  proof: ManualPaymentProof;
  /** Facturación elegida por el usuario (misma sección que la pasarela). */
  billing?: BillingDataInput | null;
  ipAddress?: string;
  userAgent?: string;
}

export interface ManualPaymentResult {
  paymentId: number;
  applicationStatus: ApplicationStatus;
  warnings: string[];
}

export class ManualPaymentRegistrationService {
  constructor(
    private readonly amounts = new PaymentAmountResolver(),
    private readonly repository = new PaymentRepository(),
    private readonly calculator = new ApplicationStatusCalculatorService(),
    private readonly integration = new AssociatesIntegrationService(),
    private readonly provisioning = new AssociateProvisioningService(),
    private readonly confirmationEmail = new PaymentConfirmationEmailService(new PaymentRepository()),
    private readonly storage = new S3StorageService(),
    private readonly facturacionNotifier = new FacturacionNotificationService(),
    private readonly coverage = new ManualPaymentCoverageService(),
  ) {}

  async getEligibility(applicationId: number) {
    const application = await prisma.membershipApplication.findUnique({
      where: { id: applicationId },
      select: {
        id: true,
        status: true,
        deletedAt: true,
        documentType: true,
        documentNumber: true,
        email: true,
        person: {
          select: {
            firstName: true,
            paternalLastName: true,
            maternalLastName: true,
            addresses: { select: { street: true, isPrimary: true } },
          },
        },
      },
    });
    if (!application || application.deletedAt) throw new ManualPaymentError("El expediente no existe.", 404);
    const paid = await prisma.payment.findFirst({ where: { applicationId, status: PaymentStatus.PAID }, select: { id: true } });
    const amounts = await this.amounts.resolve();
    const address = application.person?.addresses.find((item) => item.isPrimary) ?? application.person?.addresses[0] ?? null;
    return {
      eligible: application.status === ApplicationStatus.READY_FOR_PAYMENT && !paid,
      status: application.status,
      alreadyPaid: Boolean(paid),
      amounts,
      applicant: {
        documentType: application.documentType,
        documentNumber: application.documentNumber,
        fullName: [application.person?.firstName, application.person?.paternalLastName, application.person?.maternalLastName].filter(Boolean).join(" ").trim(),
        address: address?.street ?? "",
        email: application.email ?? "",
      },
    };
  }

  async register(input: RegisterManualPaymentInput): Promise<ManualPaymentResult> {
    if (!ALLOWED_METHODS.includes(input.method)) throw new ManualPaymentError("El medio de pago no es válido.", 400);
    const reference = input.reference.trim();
    // La referencia es opcional; si se ingresa, debe tener entre 3 y 100 caracteres.
    if (reference.length > 0 && (reference.length < 3 || reference.length > 100)) throw new ManualPaymentError("Ingrese un número de operación o referencia válido.", 400);
    if (input.comment && input.comment.length > 1000) throw new ManualPaymentError("El comentario no puede superar los 1000 caracteres.", 400);
    if (Number.isNaN(input.paidAt.getTime())) throw new ManualPaymentError("La fecha de pago no es válida.", 400);
    if (input.paidAt.getTime() > Date.now() + 5 * 60 * 1000) throw new ManualPaymentError("La fecha de pago no puede ser futura.", 400);
    if (!input.proof.fileName.trim()) throw new ManualPaymentError("El nombre del archivo del comprobante es obligatorio.", 400);
    if (input.proof.sizeBytes < 1 || input.proof.sizeBytes > MAX_BYTES) throw new ManualPaymentError("El comprobante debe pesar como máximo 5 MB.", 413);
    if (!ALLOWED_TYPES.includes(input.proof.mimeType)) throw new ManualPaymentError("El comprobante debe ser PDF, JPG o PNG.", 415);
    if (!matchesDeclaredType(input.proof.buffer, input.proof.mimeType)) throw new ManualPaymentError("El contenido del comprobante no coincide con un formato permitido.", 415);
    const resolvedBilling = input.billing ? validateManualBilling(input.billing) : null;

    const application = await prisma.membershipApplication.findUnique({
      where: { id: input.applicationId },
      select: {
        id: true,
        personId: true,
        status: true,
        deletedAt: true,
        documentType: true,
        documentNumber: true,
        email: true,
        affiliateType: true,
        person: {
          select: {
            firstName: true,
            paternalLastName: true,
            maternalLastName: true,
            addresses: { select: { street: true, isPrimary: true, countryId: true } },
          },
        },
      },
    });
    if (!application || application.deletedAt) throw new ManualPaymentError("El expediente no existe.", 404);
    if (application.status !== ApplicationStatus.READY_FOR_PAYMENT) {
      throw new ManualPaymentError("Solo se puede registrar pago manual cuando el expediente está apto para pago.", 409);
    }

    // SIE-ASOCIADOS-MANUAL-VOUCHER-02: si ya existe un voucher institucional previo,
    // no se vuelve a solicitar comprobante vía PAGO_PASARELA (evita doble comprobante).
    // Guarda específica por obligación (año del periodo), no por todo el asociado.
    const voucherYear = getMembershipYear(input.paidAt);
    const priorVouchers = application.personId
      ? await prisma.associateVoucherRequest.findMany({
          where: { personId: application.personId, status: { in: ["GENERATED", "UNCERTAIN", "RECONCILED"] } },
          select: { services: true },
        })
      : [];
    const hasPriorVoucher = priorVouchers.some(
      (request) => Array.isArray(request.services) && (request.services as Array<{ anno?: unknown }>).some((service) => Number(service?.anno) === voucherYear),
    );

    const [existingPaid, duplicateReference, amounts] = await Promise.all([
      prisma.payment.findFirst({ where: { applicationId: input.applicationId, status: PaymentStatus.PAID }, select: { id: true } }),
      reference ? prisma.payment.findFirst({ where: { gateway: PaymentGateway.BANK_TRANSFER, transactionId: reference }, select: { id: true } }) : Promise.resolve(null),
      this.amounts.resolve(),
    ]);
    if (existingPaid) throw new ManualPaymentError("El expediente ya tiene un pago registrado.", 409);
    if (duplicateReference) throw new ManualPaymentError("La referencia de pago ya fue registrada en otro expediente.", 409);

    const proofFolder = `afiliaciones/applications/${input.applicationId}/documents`;
    const proofKey = await this.storage.uploadFile(
      input.proof.buffer,
      input.proof.fileName,
      input.proof.mimeType,
      proofFolder,
    );
    const warnings: string[] = [];
    let proofReferenceUrl = proofKey;
    try {
      proofReferenceUrl = await this.storage.getPresignedUrl(proofKey, [proofFolder], [], SIE_PROOF_REFERENCE_TTL_SECONDS);
    } catch {
      warnings.push("No se pudo generar el enlace firmado del comprobante para SIE.");
    }
    let paymentId = 0;
    let integrationId: number | null = null;
    let applicationStatus: ApplicationStatus = application.status;

    await prisma.$transaction(async (tx) => {
      const payment = await tx.payment.create({
        data: {
          applicationId: input.applicationId,
          gateway: PaymentGateway.BANK_TRANSFER,
          transactionId: reference || null,
          totalAmount: new Prisma.Decimal(amounts.totalAmount),
          registrationAmount: new Prisma.Decimal(amounts.registrationAmount),
          membershipFeeAmount: new Prisma.Decimal(amounts.membershipFeeAmount),
          currency: Currency.PEN,
          status: PaymentStatus.PAID,
          paymentDate: input.paidAt,
          gatewayTransactionDate: input.paidAt,
          paymentChannel: "MANUAL",
          paymentMethod: input.method,
          gatewayPayload: {
            manualPayment: true,
            registeredBy: input.actorUserId,
            method: input.method,
            reference: reference || null,
            comment: input.comment,
            paidAt: input.paidAt.toISOString(),
            proofFileUrl: proofKey,
          },
        },
        select: { id: true },
      });
      paymentId = payment.id;

      const applicantAddress = application.person?.addresses.find((item) => item.isPrimary) ?? application.person?.addresses[0] ?? null;
      const billing = resolvedBilling
        ? buildManualPaymentBillingFromInput(resolvedBilling, payment.id, applicantAddress?.countryId ?? null)
        : buildManualPaymentBilling(application, payment.id);
      if (billing) await tx.billing.create({ data: billing });

      await tx.applicationDocument.create({
        data: {
          applicationId: input.applicationId,
          category: DocumentCategory.PAYMENT_VOUCHER,
          fileUrl: proofKey,
          fileName: input.proof.fileName,
          mimeType: input.proof.mimeType,
          sizeBytes: BigInt(input.proof.sizeBytes),
        },
      });

      applicationStatus = await this.calculator.recalculate(input.applicationId, tx, (preparedId) => { integrationId = preparedId; });
      if (applicationStatus !== ApplicationStatus.COMPLETED) {
        throw new ManualPaymentError("El expediente no cumple las condiciones para completarse.", 409);
      }

      if (integrationId === null) {
        if (hasPriorVoucher) {
          warnings.push("Existe un voucher institucional previo para este asociado; no se envió PAGO_MANUAL. Vincular el pago con el voucher existente y validar con Facturación.");
        } else {
          try {
            const source = await this.repository.findActivePaymentIntegrationSource(payment.id, tx);
            const prepared = source
              ? await this.integration.prepareManualPayment(source, tx, { fileName: input.proof.fileName, content: input.proof.buffer, url: proofReferenceUrl })
              : null;
            if (prepared) integrationId = prepared.id;
          } catch (error) {
            warnings.push("No se pudo preparar la integración con SIE; el pago quedó registrado y puede reintentarse.");
            console.error("[MANUAL_PAYMENT] No se pudo preparar integración SIE.", { applicationId: input.applicationId, errorName: error instanceof Error ? error.name : typeof error });
          }
        }
      }

      await tx.auditLog.create({
        data: {
          userId: input.actorUserId,
          action: "MANUAL_PAYMENT_REGISTERED",
          entity: "Payment",
          entityId: String(payment.id),
          oldValues: { applicationStatus: application.status },
          newValues: {
            applicationStatus,
            applicationId: input.applicationId,
            amount: amounts.totalAmount,
            method: input.method,
            reference,
            comment: input.comment,
            proofFileUrl: proofKey,
          },
          ipAddress: input.ipAddress,
          userAgent: input.userAgent,
        },
      });
    });

    await institutionalIncorporationCodeCoordinator.ensureCodeForCompletedApplication(input.applicationId, {
      sourceEvent: "MANUAL_PAYMENT",
      authorizedByUserId: input.actorUserId,
    });
    if (integrationId !== null) {
      try {
        await this.integration.processAfterCommit(integrationId);
      } catch {
        warnings.push("La integración con SIE quedó pendiente de procesamiento.");
      }
    }

    try {
      await this.provisioning.provisionCompletedApplication(input.applicationId);
    } catch (error) {
      warnings.push("El pago quedó registrado, pero no se pudo crear o activar la cuenta del asociado.");
      console.error("[MANUAL_PAYMENT] Falló el aprovisionamiento de cuenta.", { applicationId: input.applicationId, errorName: error instanceof Error ? error.name : typeof error });
    }

    try {
      const integration = await prisma.associateIntegration.findUnique({
        where: { applicationId: input.applicationId },
        select: { status: true, operation: true, externalVoucher: true, externalCuotas: true, requestPayloadSnapshot: true },
      });
      const snapshot = integration?.requestPayloadSnapshot as { Operacion?: string; servicios?: unknown } | null;
      const isManualPayment = integration?.operation === "PAGO_MANUAL" || snapshot?.Operacion === "PAGO_MANUAL";
      if (isManualPayment && application.personId) {
        const externalServices = parseCoverageServices(integration?.externalCuotas);
        const services = externalServices.length > 0 ? externalServices : parseCoverageServices(snapshot?.servicios);
        if (services.length > 0) {
          const syncedVoucher = integration?.status === "SYNCED" ? integration.externalVoucher ?? null : null;
          const baseInput = {
            personId: application.personId,
            documentType: application.documentType,
            documentNumber: application.documentNumber,
            paymentId,
            membershipType: application.affiliateType === "STUDENT" ? "Estudiante" : "Activo",
            services,
            coveredAt: input.paidAt,
          };
          if (syncedVoucher != null) {
            await this.coverage.apply({ ...baseInput, voucher: syncedVoucher });
          } else {
            await this.coverage.ensurePendingInscription({ ...baseInput, voucher: null });
          }
        }
      }
    } catch (error) {
      warnings.push("El pago quedó registrado, pero la cobertura de membresía/carnet quedó pendiente de recuperación.");
      console.error("[MANUAL_PAYMENT] No se pudo aplicar cobertura financiera.", { applicationId: input.applicationId, errorName: error instanceof Error ? error.name : typeof error });
    }

    try {
      await this.confirmationEmail.sendIfNeeded(paymentId);
    } catch {
      warnings.push("El pago quedó registrado, pero no se pudo enviar el correo de confirmación.");
    }

    return { paymentId, applicationStatus, warnings };
  }
}

function parseCoverageServices(raw: unknown): CoverageServiceLine[] {
  if (!Array.isArray(raw)) return [];
  return (raw as Array<Record<string, unknown>>)
    .map((item): CoverageServiceLine | null => {
      const concept = item.concepto === "INSCRIPCION" ? "INSCRIPCION" : item.concepto === "CUOTA" ? "CUOTA" : null;
      const anno = Number(item.anno);
      const monto = Number(item.monto);
      const moneda = typeof item.moneda === "string" ? item.moneda : null;
      if (!concept || !Number.isSafeInteger(anno) || !Number.isFinite(monto) || !moneda) return null;
      return { concept, anno, monto, moneda, fechaInicio: typeof item.fechaInicio === "string" ? item.fechaInicio : null, fechaFin: typeof item.fechaFin === "string" ? item.fechaFin : null };
    })
    .filter((line): line is CoverageServiceLine => line !== null);
}

const BILLING_DOCUMENT_TYPE: Partial<Record<DocumentType, BillingDocumentType>> = {
  DNI: BillingDocumentType.DNI,
  CE: BillingDocumentType.CE,
  PASSPORT: BillingDocumentType.PASSPORT,
};

type ManualBillingSource = {
  documentType: DocumentType;
  documentNumber: string;
  email: string;
  person: {
    firstName: string;
    paternalLastName: string;
    maternalLastName: string | null;
    addresses: { street: string; isPrimary: boolean; countryId: number | null }[];
  } | null;
};

/**
 * Un pago manual no captura datos de facturación, pero la integración SIE exige
 * un Billing persistido. Se emite una boleta a nombre de la propia persona.
 */
function buildManualPaymentBilling(source: ManualBillingSource, paymentId: number) {
  const person = source.person;
  if (!person) return null;
  const documentType = BILLING_DOCUMENT_TYPE[source.documentType];
  const fullName = [person.firstName, person.paternalLastName, person.maternalLastName]
    .filter(Boolean)
    .join(" ")
    .trim();
  if (!documentType || !fullName || !source.documentNumber.trim()) return null;
  const address = person.addresses.find((item) => item.isPrimary) ?? person.addresses[0] ?? null;
  return {
    paymentId,
    taxId: source.documentNumber,
    businessName: fullName,
    billingAddress: address?.street.trim() || null,
    billingEmail: source.email.trim() || null,
    documentType,
    receiptType: BillingReceiptType.BOLETA,
    billingContact: fullName,
    countryId: address?.countryId ?? null,
    verificationSource: BillingVerificationSource.PERSON_DATA,
    verificationStatus: BillingVerificationStatus.VERIFIED,
  };
}

/** Valida la facturación seleccionada con el mismo schema que la pasarela. */
function validateManualBilling(value: BillingDataInput): BillingDataInput {
  const parsed = billingDataSchema.safeParse(value);
  if (!parsed.success) throw new ManualPaymentError("Complete correctamente los datos de facturación.", 400);
  return parsed.data;
}

/** Mapea la facturación elegida (misma estructura que pasarela) al registro Billing. */
export function buildManualPaymentBillingFromInput(billing: BillingDataInput, paymentId: number, countryId: number | null) {
  const isInvoice = billing.tipoDocumento === "RUC";
  return {
    paymentId,
    taxId: billing.numeroDocumento,
    businessName: billing.razonSocial,
    billingAddress: billing.direccionFiscal?.trim() || null,
    billingEmail: billing.emailFacturacion?.trim() || null,
    documentType: billing.tipoDocumento as BillingDocumentType,
    receiptType: isInvoice ? BillingReceiptType.FACTURA : BillingReceiptType.BOLETA,
    billingContact: billing.responsable?.trim() || null,
    countryId,
    verificationSource: isInvoice ? BillingVerificationSource.SUNAT : BillingVerificationSource.PERSON_DATA,
    verificationStatus: BillingVerificationStatus.VERIFIED,
  };
}
