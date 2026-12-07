import type { BillingDataValue } from "@/modules/afiliaciones/payments/Components/BillingDataSection";
import type { VoucherBillingInput } from "@/modules/afiliaciones/vouchers/Models/VoucherRequest";

/** Mapea la facturación compartida (misma que pasarela) al contrato SIE de PAGO_MANUAL. */
export function toVoucherBilling(b: BillingDataValue): VoucherBillingInput {
  if (b.tipoDocumento === "RUC") {
    return { tipoFacturacion: "01", tipDocFacturacion: "6", numDocFacturacion: b.numeroDocumento, razonSocial: b.razonSocial, dirFacturacion: b.direccionFiscal, nombreContactoFact: b.responsable, correoContactoFact: b.emailFacturacion };
  }
  const tipDocFacturacion = b.tipoDocumento === "CE" ? "4" : b.tipoDocumento === "PASSPORT" ? "7" : "1";
  return { tipoFacturacion: "03", tipDocFacturacion, numDocFacturacion: b.numeroDocumento, dirFacturacion: b.direccionFiscal, nombreContactoFact: b.responsable, correoContactoFact: b.emailFacturacion };
}

export function toBillingDocumentType(value: string): BillingDataValue["tipoDocumento"] {
  return value === "CE" || value === "PASSPORT" || value === "RUC" ? value : "DNI";
}
