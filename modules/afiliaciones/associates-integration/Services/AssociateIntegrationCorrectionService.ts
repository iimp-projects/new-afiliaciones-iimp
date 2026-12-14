import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { AssociateIntegrationSnapshotBuilder, AssociateSnapshotBuildError, type AssociateSnapshotSource } from "./AssociateIntegrationSnapshotBuilder";
import type { AssociateRequestPayloadSnapshot, SieAssociateOperation } from "../Models/AssociateIntegration";
import { listIntegrationCorrectionHistory, type IntegrationCorrectionHistoryItem } from "../Repositories/AssociateIntegrationCorrectionHistory";
import { z } from "zod";

export class IntegrationCorrectionError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "IntegrationCorrectionError";
  }
}

const emptyToUndefined = <T extends z.ZodTypeAny>(schema: T) => z.preprocess((value) => (typeof value === "string" && value.trim() === "" ? undefined : value), schema);
const emptyToNull = <T extends z.ZodTypeAny>(schema: T) => z.preprocess((value) => (typeof value === "string" && value.trim() === "" ? null : value), schema);

const correctionSchema = z.object({
  reason: z.string().trim().min(3).max(500),
  personal: z.object({
    firstName: emptyToUndefined(z.string().trim().min(1).max(100).optional()),
    paternalLastName: emptyToUndefined(z.string().trim().min(1).max(100).optional()),
    maternalLastName: emptyToUndefined(z.string().trim().min(1).max(100).optional()),
    gender: z.enum(["MALE", "FEMALE", "OTHER", "PREFER_NOT_TO_SAY"]).nullable().optional(),
    email: emptyToUndefined(z.string().trim().email().max(150).optional()),
    phone: emptyToUndefined(z.string().trim().min(5).max(50).optional()),
    address: emptyToUndefined(z.string().trim().min(3).max(255).optional()),
  }).default({}),
  billing: z.object({
    receiptType: z.enum(["BOLETA", "FACTURA"]).nullable().optional(),
    documentType: z.enum(["DNI", "CE", "PASSPORT", "RUC"]).nullable().optional(),
    taxId: emptyToUndefined(z.string().trim().min(1).max(20).optional()),
    businessName: emptyToUndefined(z.string().trim().min(1).max(250).optional()),
    billingAddress: emptyToNull(z.string().trim().max(250).nullable().optional()),
    billingContact: emptyToNull(z.string().trim().max(150).nullable().optional()),
    billingEmail: z.preprocess((value) => (typeof value === "string" && value.trim() === "" ? null : value), z.string().trim().email().max(150).nullable().optional()),
  }).nullable().optional(),
});

export type IntegrationCorrectionInput = z.infer<typeof correctionSchema>;

type CorrectionChange = { field: string; label: string; oldValue: string | null; newValue: string | null };

export type IntegrationCorrectionData = {
  integrationId: number;
  applicationId: number;
  affiliateType: string;
  status: string;
  canEdit: boolean;
  error: { code: string | null; message: string | null };
  personal: {
    firstName: string | null;
    paternalLastName: string | null;
    maternalLastName: string | null;
    gender: string | null;
    email: string | null;
    phone: string | null;
    address: string | null;
  };
  billing: {
    receiptType: string | null;
    documentType: string | null;
    taxId: string | null;
    businessName: string | null;
    billingAddress: string | null;
    billingContact: string | null;
    billingEmail: string | null;
  } | null;
  history: IntegrationCorrectionHistoryItem[];
};

function normalizeChangeValue(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export class AssociateIntegrationCorrectionService {
  async getCorrectionData(integrationId: number): Promise<IntegrationCorrectionData> {
    const integration = await prisma.associateIntegration.findUnique({
      where: { id: integrationId },
      select: {
        id: true,
        applicationId: true,
        status: true,
        lastErrorCode: true,
        lastErrorMessage: true,
        application: {
          select: {
            affiliateType: true,
            email: true,
            phone: true,
            person: {
              select: {
                firstName: true,
                paternalLastName: true,
                maternalLastName: true,
                gender: true,
                addresses: { orderBy: [{ isPrimary: "desc" }, { id: "desc" }], take: 1, select: { street: true } },
              },
            },
            payments: {
              where: { status: "PAID" },
              orderBy: [{ paymentDate: "desc" }, { id: "desc" }],
              take: 1,
              select: {
                billing: {
                  select: {
                    receiptType: true,
                    documentType: true,
                    taxId: true,
                    businessName: true,
                    billingAddress: true,
                    billingContact: true,
                    billingEmail: true,
                    verificationStatus: true,
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!integration) throw new IntegrationCorrectionError("Integración no encontrada.", 404);
    const person = integration.application.person;
    const billing = integration.application.payments[0]?.billing ?? null;
    return {
      integrationId: integration.id,
      applicationId: integration.applicationId,
      affiliateType: integration.application.affiliateType,
      status: integration.status,
      canEdit: integration.status === "FAILED",
      error: { code: integration.lastErrorCode, message: integration.lastErrorMessage },
      personal: {
        firstName: person?.firstName ?? null,
        paternalLastName: person?.paternalLastName ?? null,
        maternalLastName: person?.maternalLastName ?? null,
        gender: person?.gender ?? null,
        email: integration.application.email,
        phone: integration.application.phone,
        address: person?.addresses[0]?.street ?? null,
      },
      billing: billing
        ? {
            receiptType: billing.receiptType,
            documentType: billing.documentType,
            taxId: billing.taxId,
            businessName: billing.businessName,
            billingAddress: billing.billingAddress,
            billingContact: billing.billingContact,
            billingEmail: billing.billingEmail,
          }
        : null,
      history: await listIntegrationCorrectionHistory(integrationId),
    };
  }

  async correctFailedIntegration(integrationId: number, rawInput: unknown, userId: number) {
    const parsed = correctionSchema.safeParse(rawInput);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new IntegrationCorrectionError(issue ? `${issue.path.join(".")}: ${issue.message}` : "Datos de corrección inválidos.", 422);
    }
    const input = parsed.data;

    return prisma.$transaction(async (tx) => {
      const integration = await tx.associateIntegration.findUnique({
        where: { id: integrationId },
        select: { id: true, applicationId: true, trigger: true, status: true, lastErrorCode: true, lastErrorMessage: true, attempts: true, requestPayloadSnapshot: true },
      });
      if (!integration) throw new IntegrationCorrectionError("Integración no encontrada.", 404);
      if (integration.status !== "FAILED") throw new IntegrationCorrectionError("Solo se pueden corregir integraciones en estado Requiere revisión (FAILED).", 409);
      if (integration.trigger !== "ACTIVE_PAYMENT") throw new IntegrationCorrectionError("Solo se puede reconstruir el payload de integraciones de pago activo.", 409);

      const application = await tx.membershipApplication.findUnique({
        where: { id: integration.applicationId },
        select: {
          id: true,
          personId: true,
          documentType: true,
          documentNumber: true,
          email: true,
          phone: true,
          affiliateType: true,
          person: {
            select: {
              id: true,
              firstName: true,
              paternalLastName: true,
              maternalLastName: true,
              gender: true,
              addresses: { orderBy: [{ isPrimary: "desc" }, { id: "desc" }], take: 1, select: { id: true, street: true, addressTypeId: true } },
              contacts: { orderBy: [{ isPrimary: "desc" }, { id: "desc" }], take: 1, select: { id: true, email: true, phoneNumber: true } },
            },
          },
          payments: {
            where: { status: "PAID" },
            orderBy: [{ paymentDate: "desc" }, { id: "desc" }],
            take: 1,
            select: {
              id: true,
              gateway: true,
              paymentMethod: true,
              paymentBrand: true,
              paymentChannel: true,
              cardType: true,
              paymentDate: true,
              currency: true,
              registrationAmount: true,
              membershipFeeAmount: true,
              totalAmount: true,
              billing: {
                select: {
                  id: true,
                  receiptType: true,
                  documentType: true,
                  taxId: true,
                  businessName: true,
                  billingAddress: true,
                  billingContact: true,
                  billingEmail: true,
                },
              },
            },
          },
        },
      });
      if (!application?.person || !application.personId) throw new IntegrationCorrectionError("La postulación no tiene persona vinculada.", 409);
      const payment = application.payments[0];
      if (!payment) throw new IntegrationCorrectionError("No existe un pago aprobado para reconstruir el payload.", 409);
      if (payment.registrationAmount === null || payment.membershipFeeAmount === null) throw new IntegrationCorrectionError("El pago no tiene desglose de inscripción y cuota editable.", 409);
      if (!payment.paymentDate) throw new IntegrationCorrectionError("El pago no tiene fecha efectiva persistida.", 409);
      if (payment.currency !== "PEN") throw new IntegrationCorrectionError("La integración V1 solo admite pagos en PEN.", 409);

      const person = application.person;
      const oldAddress = person.addresses[0]?.street ?? null;
      const oldBilling = payment.billing;
      const merged = {
        firstName: input.personal.firstName ?? person.firstName,
        paternalLastName: input.personal.paternalLastName ?? person.paternalLastName,
        maternalLastName: input.personal.maternalLastName ?? person.maternalLastName,
        gender: input.personal.gender !== undefined ? input.personal.gender : person.gender,
        email: input.personal.email ?? application.email,
        phone: input.personal.phone ?? application.phone,
        address: input.personal.address ?? oldAddress,
      };
      const isActive = application.affiliateType === "ACTIVE";
      const billingInput = input.billing ?? null;
      const mergedBilling = isActive
        ? {
            receiptType: billingInput?.receiptType !== undefined ? billingInput.receiptType : oldBilling?.receiptType ?? null,
            documentType: billingInput?.documentType !== undefined ? billingInput.documentType : oldBilling?.documentType ?? null,
            taxId: billingInput?.taxId ?? oldBilling?.taxId ?? null,
            businessName: billingInput?.businessName ?? oldBilling?.businessName ?? null,
            billingAddress: billingInput?.billingAddress !== undefined ? billingInput.billingAddress : oldBilling?.billingAddress ?? null,
            billingContact: billingInput?.billingContact !== undefined ? billingInput.billingContact : oldBilling?.billingContact ?? null,
            billingEmail: billingInput?.billingEmail !== undefined ? billingInput.billingEmail : oldBilling?.billingEmail ?? null,
          }
        : null;

      const changes: CorrectionChange[] = [];
      const addChange = (field: string, label: string, oldValue: string | null | undefined, newValue: string | null | undefined) => {
        const before = normalizeChangeValue(oldValue);
        const after = normalizeChangeValue(newValue);
        if (before !== after) changes.push({ field, label, oldValue: before, newValue: after });
      };
      addChange("firstName", "Nombres", person.firstName, merged.firstName);
      addChange("paternalLastName", "Apellido paterno", person.paternalLastName, merged.paternalLastName);
      addChange("maternalLastName", "Apellido materno", person.maternalLastName, merged.maternalLastName);
      addChange("gender", "Género", person.gender, merged.gender);
      addChange("email", "Correo", application.email, merged.email);
      addChange("phone", "Teléfono", application.phone, merged.phone);
      addChange("address", "Dirección", oldAddress, merged.address);
      if (mergedBilling) {
        addChange("billing.receiptType", "Tipo de comprobante", oldBilling?.receiptType, mergedBilling.receiptType);
        addChange("billing.documentType", "Tipo de documento", oldBilling?.documentType, mergedBilling.documentType);
        addChange("billing.taxId", "Documento / RUC", oldBilling?.taxId, mergedBilling.taxId);
        addChange("billing.businessName", "Razón social", oldBilling?.businessName, mergedBilling.businessName);
        addChange("billing.billingAddress", "Dirección fiscal", oldBilling?.billingAddress, mergedBilling.billingAddress);
        addChange("billing.billingContact", "Contacto de facturación", oldBilling?.billingContact, mergedBilling.billingContact);
        addChange("billing.billingEmail", "Correo de facturación", oldBilling?.billingEmail, mergedBilling.billingEmail);
      }
      if (changes.length === 0) throw new IntegrationCorrectionError("No se detectaron cambios en los datos.", 400);
      if (isActive) {
        if (!mergedBilling?.taxId || !mergedBilling.businessName || !mergedBilling.receiptType || !mergedBilling.documentType) {
          throw new IntegrationCorrectionError("Completa tipo de comprobante, tipo de documento, documento/RUC y razón social.", 422);
        }
      }

      const addressForSnapshot = merged.address ?? person.addresses[0]?.street ?? "";
      const source: AssociateSnapshotSource = {
        documentType: application.documentType,
        documentNumber: application.documentNumber,
        email: merged.email,
        phone: merged.phone,
        person: {
          firstName: merged.firstName,
          paternalLastName: merged.paternalLastName,
          maternalLastName: merged.maternalLastName,
          gender: merged.gender,
          addresses: addressForSnapshot ? [{ street: addressForSnapshot, isPrimary: true }] : [],
        },
        billing: mergedBilling
          ? {
              receiptType: mergedBilling.receiptType,
              documentType: mergedBilling.documentType,
              taxId: mergedBilling.taxId ?? "",
              businessName: mergedBilling.businessName ?? "",
              billingAddress: mergedBilling.billingAddress,
              billingEmail: mergedBilling.billingEmail,
              billingContact: mergedBilling.billingContact,
            }
          : null,
      };
      const operation: SieAssociateOperation = payment.paymentChannel === "MANUAL" || String(payment.gateway) === "BANK_TRANSFER" ? "PAGO_MANUAL" : "PAGO_PASARELA";
      let snapshot: AssociateRequestPayloadSnapshot;
      try {
        snapshot = new AssociateIntegrationSnapshotBuilder().activeFrom(
          source,
          payment.paymentDate,
          { registration: payment.registrationAmount.toNumber(), monthlyFee: payment.membershipFeeAmount.toNumber(), total: payment.totalAmount.toNumber() },
          {
            id: payment.id,
            gateway: payment.gateway,
            method: payment.paymentMethod,
            brand: payment.paymentBrand,
            channel: payment.paymentChannel,
            cardType: payment.cardType,
            fecha: payment.paymentDate,
          },
          operation,
        );
      } catch (error) {
        if (error instanceof AssociateSnapshotBuildError) throw new IntegrationCorrectionError(error.message, 422);
        throw new IntegrationCorrectionError(error instanceof Error ? error.message : "No se pudo reconstruir el payload SIE.", 422);
      }
      const previousSnapshot = integration.requestPayloadSnapshot as AssociateRequestPayloadSnapshot | null;
      if (snapshot.Operacion === "PAGO_MANUAL" && snapshot.Pago && previousSnapshot?.Pago) {
        const comprobante = snapshot.Pago.Comprobante ?? previousSnapshot.Pago.Comprobante;
        const pdfReference = snapshot.Pago.pdfReference ?? previousSnapshot.Pago.pdfReference;
        if (comprobante || pdfReference) {
          snapshot.Pago = {
            ...snapshot.Pago,
            ...(comprobante ? { Comprobante: comprobante } : {}),
            ...(pdfReference ? { pdfReference } : {}),
          };
        }
      }

      await tx.person.update({
        where: { id: application.personId },
        data: {
          firstName: merged.firstName,
          paternalLastName: merged.paternalLastName,
          maternalLastName: merged.maternalLastName,
          gender: merged.gender,
        },
      });
      await tx.membershipApplication.update({
        where: { id: application.id },
        data: { email: merged.email, phone: merged.phone },
      });
      const contact = person.contacts[0];
      if (contact) {
        await tx.personContact.update({ where: { id: contact.id }, data: { email: merged.email, phoneNumber: merged.phone } });
      } else {
        await tx.personContact.create({ data: { personId: application.personId, phoneType: "MOBILE", phoneNumber: merged.phone, email: merged.email, isPrimary: true } });
      }
      if (merged.address) {
        const address = person.addresses[0];
        if (address) {
          await tx.address.update({ where: { id: address.id }, data: { street: merged.address } });
        } else {
          const addressType = await tx.addressType.findFirst({ orderBy: { id: "asc" }, select: { id: true } });
          if (!addressType) throw new IntegrationCorrectionError("No existe un tipo de dirección configurado.", 409);
          await tx.address.create({ data: { personId: application.personId, addressTypeId: addressType.id, street: merged.address, isPrimary: person.addresses.length === 0 } });
        }
      }
      if (isActive && mergedBilling) {
        const billingData = {
          receiptType: mergedBilling.receiptType,
          documentType: mergedBilling.documentType,
          taxId: mergedBilling.taxId!,
          businessName: mergedBilling.businessName!,
          billingAddress: mergedBilling.billingAddress,
          billingContact: mergedBilling.billingContact,
          billingEmail: mergedBilling.billingEmail,
          verificationSource: "MANUAL" as const,
          verificationStatus: "NOT_VERIFIED" as const,
          verifiedBusinessName: null,
          verifiedBillingAddress: null,
          verifiedTaxStatus: null,
          verifiedTaxCondition: null,
          verifiedAt: null,
        };
        if (oldBilling) {
          await tx.billing.update({ where: { id: oldBilling.id }, data: billingData });
        } else {
          await tx.billing.create({ data: { paymentId: payment.id, ...billingData } });
        }
      }

      const updated = await tx.associateIntegration.updateMany({
        where: { id: integration.id, status: "FAILED" },
        data: {
          status: "RETRYABLE",
          requestPayloadSnapshot: snapshot as unknown as Prisma.InputJsonValue,
          lastErrorHttpStatus: null,
          lastErrorCode: null,
          lastErrorMessage: null,
          lastErrorIdentifier: null,
          lastErrorDetails: Prisma.DbNull,
        },
      });
      if (updated.count !== 1) throw new IntegrationCorrectionError("La integración cambió mientras se aplicaba la corrección.", 409);
      await tx.auditLog.create({
        data: {
          userId,
          action: "CORRECT_ASSOCIATE_INTEGRATION_DATA",
          entity: "AssociateIntegration",
          entityId: String(integration.id),
          oldValues: { status: "FAILED", errorCode: integration.lastErrorCode, errorMessage: integration.lastErrorMessage },
          newValues: { status: "RETRYABLE", reason: input.reason, payloadRebuilt: true, changes },
        },
      });
      return { integrationId: integration.id, applicationId: integration.applicationId, status: "RETRYABLE" as const, changes };
    });
  }
}
