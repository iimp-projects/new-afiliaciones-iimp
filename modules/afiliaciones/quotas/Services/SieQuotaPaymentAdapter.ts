import type { PaymentMethod } from "@prisma/client";
import { AssociatesApiClient, type AssociatesCreateResult } from "@/modules/afiliaciones/associates-integration/Clients/AssociatesApiClient";
import { AssociatesPayloadMapper, toSieDocumentType } from "@/modules/afiliaciones/associates-integration/Mappers/AssociatesPayloadMapper";
import type { AssociateRequestPayloadSnapshot, SieAssociateOperation, SiePaymentType } from "@/modules/afiliaciones/associates-integration/Models/AssociateIntegration";
import { limaYmd } from "@/modules/afiliaciones/associates-integration/Services/AssociateIntegrationSnapshotBuilder";

export type SieQuotaPaymentLineData = {
  year: number;
  concept: "CUOTA" | "INSCRIPCION";
  currency: "S/" | "US$";
  amount: string | number;
  cortesia?: boolean;
};

export type SieQuotaPaymentPersonData = {
  documentType: string;
  documentNumber: string;
  firstName: string;
  paternalLastName: string;
  maternalLastName: string | null;
  gender: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  affiliateType?: string | null;
};

export type SieQuotaPaymentBillingData = {
  receiptType: string | null;
  documentType: string | null;
  taxId: string;
  businessName: string;
  billingAddress: string | null;
  billingEmail: string | null;
  billingContact: string | null;
} | null;

export type QuotaInstitutionalPortInput = {
  paymentId: number;
  personId: number;
  operationNumber: string;
  totalAmount: string;
  currency: string;
  lines: Array<{ year: number; concept: "CUOTA"; currency: string; amount: string }>;
  person: SieQuotaPaymentPersonData;
  billing: SieQuotaPaymentBillingData;
  paidAt: Date;
  paymentMethod?: PaymentMethod | string | null;
  paymentBrand?: string | null;
  reference?: string | null;
  cardType?: string | null;
};

export type QuotaInstitutionalPortResult = {
  voucher: number | null;
  mode: "SIE" | "SIMULATED_LOCAL";
  reference: string;
  externalAssociateCode?: number;
  receipt?: { type?: string; serie?: string; number?: string; pdfReference?: string };
  cuotas?: Array<{ concepto: string; anno: number; monto: number; moneda: string; fechaInicio?: string; fechaFin?: string }>;
};

export type SieQuotaPaymentSendResult = {
  payload: AssociateRequestPayloadSnapshot;
  result: AssociatesCreateResult;
};

type CreationClient = Pick<AssociatesApiClient, "createAssociate">;

/**
 * ADVANCE-QUOTAS-PAYMENT-INTEGRATION-03
 *
 * Adaptador delgado sobre el contrato institucional YA EXISTENTE
 * (POST /asociados) para pagos de cuotas. Reutiliza AssociatesApiClient y
 * AssociatesPayloadMapper; no crea endpoints ni contratos nuevos.
 * El payload de pago contiene conceptos/anualidades/importes y no exige que
 * la cuota exista previamente en SIE.
 */
export class SieQuotaPaymentAdapter {
  private clientInstance: CreationClient | null;
  private readonly mapper = new AssociatesPayloadMapper();

  public constructor(private readonly client: CreationClient | null = null) {
    this.clientInstance = client;
  }

  public buildPayload(input: QuotaInstitutionalPortInput, operation: SieAssociateOperation): AssociateRequestPayloadSnapshot {
    const person = input.person;
    const billing = input.billing;
    const address = person.address?.trim() || billing?.billingAddress?.trim() || "";
    const phone = person.phone?.trim() || "";
    const email = person.email?.trim() || billing?.billingEmail?.trim() || "";
    const isInvoice = billing?.receiptType === "FACTURA" || billing?.documentType === "RUC";
    const billingDocumentType = billing?.documentType?.toUpperCase() ?? null;
    const billingDocCode: "1" | "4" | "7" | "6" = billingDocumentType === "RUC" ? "6" : billingDocumentType === "CE" ? "4" : billingDocumentType === "PASSPORT" ? "7" : "1";
    const personDocCode = toSieDocumentType(person.documentType);
    const affiliationType = /ESTUDIANTE|STUDENT|^E$/i.test(`${person.affiliateType ?? ""}`.trim()) ? "E" : "A";
    const tipoPago: SiePaymentType = operation === "PAGO_PASARELA"
      ? gatewayTipoPago(input.paymentBrand, input.paymentMethod)
      : manualTipoPago(input.paymentMethod, input.reference);

    const snapshot: AssociateRequestPayloadSnapshot = {
      Operacion: operation,
      Pago: {
        NumeroOperacion: input.operationNumber.trim().slice(0, 40),
        TipoPago: tipoPago,
        Fecha: limaYmd(input.paidAt),
      },
      TipoDocumento: personDocCode,
      NumDocumento: person.documentNumber.trim(),
      Tipo: affiliationType,
      Nombres: person.firstName.trim(),
      ApellidoPaterno: person.paternalLastName.trim(),
      ApellidoMaterno: person.maternalLastName?.trim() ?? "",
      Direccion: address,
      Telefono: phone,
      Email: email,
      ...(person.gender === "MALE" || person.gender === "M" ? { Sexo: "M" as const } : person.gender === "FEMALE" || person.gender === "F" ? { Sexo: "F" as const } : {}),
      TipoFacturacion: isInvoice ? "01" : "03",
      TipDocFacturacion: isInvoice ? "6" : billingDocCode === "6" ? personDocCode : billingDocCode,
      NumDocFacturacion: billing?.taxId?.trim() || person.documentNumber.trim(),
      ...(isInvoice
        ? {
            RazonSocial: billing?.businessName?.trim() ?? "",
            ...(billing?.billingContact?.trim() ? { NombreContactoFact: billing.billingContact.trim() } : {}),
            ...(billing?.billingEmail?.trim() ? { CorreoContactoFact: billing.billingEmail.trim() } : {}),
          }
        : {
            ApellidoPaternoFact: person.paternalLastName.trim(),
            ApellidoMaternoFact: person.maternalLastName?.trim() ?? "",
            NombresFact: person.firstName.trim(),
            ...(billing?.billingContact?.trim() ? { NombreContactoFact: billing.billingContact.trim() } : {}),
            ...(billing?.billingEmail?.trim() ? { CorreoContactoFact: billing.billingEmail.trim() } : {}),
          }),
      DirFacturacion: billing?.billingAddress?.trim() || address,
      servicios: input.lines.map((line) => {
        if (line.currency !== "S/" && line.currency !== "US$") {
          throw new Error(`Moneda no soportada para integración institucional: ${line.currency}.`);
        }
        return {
          concepto: line.concept,
          anno: line.year,
          moneda: line.currency,
          monto: Number(line.amount),
          cortesia: false,
        };
      }),
    };
    return this.mapper.map(snapshot);
  }

  public async sendManual(input: QuotaInstitutionalPortInput): Promise<QuotaInstitutionalPortResult> {
    const sent = await this.send(input, "PAGO_MANUAL");
    if (sent.result.voucher == null || !Number.isInteger(sent.result.voucher)) {
      throw new Error("SIE no devolvió un número de voucher válido para el pago manual consolidado.");
    }
    return toPortResult(sent.result);
  }

  public async sendGateway(input: QuotaInstitutionalPortInput): Promise<QuotaInstitutionalPortResult> {
    const sent = await this.send(input, "PAGO_PASARELA");
    return toPortResult(sent.result);
  }

  public async send(input: QuotaInstitutionalPortInput, operation: SieAssociateOperation): Promise<SieQuotaPaymentSendResult> {
    const payload = this.buildPayload(input, operation);
    const result = await this.getClient().createAssociate(payload);
    return { payload, result };
  }

  private getClient(): CreationClient {
    if (!this.clientInstance) this.clientInstance = new AssociatesApiClient();
    return this.clientInstance;
  }
}

export function manualTipoPago(method: PaymentMethod | string | null | undefined, reference?: string | null): SiePaymentType {
  const normalized = String(method ?? "").toUpperCase();
  if (normalized === "CASH") return 2;
  if (normalized === "WALLET" || /YAPE|PLIN/i.test(reference ?? "")) return 4;
  if (normalized === "BANK_TRANSFER") return 1;
  if (normalized === "UNKNOWN" || normalized === "CARD") return 3;
  return 1;
}

export function gatewayTipoPago(brand?: string | null, method?: PaymentMethod | string | null): SiePaymentType {
  const normalizedBrand = String(brand ?? "").toUpperCase();
  if (normalizedBrand.includes("YAPE") || normalizedBrand.includes("PLIN")) return 4;
  if (String(method ?? "").toUpperCase() === "WALLET") return 4;
  return 5;
}

function toPortResult(result: AssociatesCreateResult): QuotaInstitutionalPortResult {
  return {
    voucher: result.voucher ?? null,
    mode: "SIE",
    reference: result.ingreso ?? result.externalMessage ?? `SIE-${result.externalAssociateCode}`,
    externalAssociateCode: result.externalAssociateCode,
    ...(result.receipt ? { receipt: result.receipt } : {}),
    ...(result.cuotas ? { cuotas: result.cuotas } : {}),
  };
}
