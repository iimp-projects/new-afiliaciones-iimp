import { describe, expect, it } from "vitest";
import { buildManualPaymentBillingFromInput } from "../Services/ManualPaymentRegistrationService";

const base = { numeroDocumento: "20100000001", razonSocial: "EMPRESA DE EJEMPLO S.A.C.", direccionFiscal: "Av. Principal 100", responsable: "Rosa Salas", emailFacturacion: "pagos@ejemplo.com" };

describe("buildManualPaymentBillingFromInput", () => {
  it("RUC → factura con datos de empresa", () => {
    const billing = buildManualPaymentBillingFromInput({ tipoDocumento: "RUC", ...base }, 10, 1);
    expect(billing).toMatchObject({ paymentId: 10, taxId: "20100000001", businessName: "EMPRESA DE EJEMPLO S.A.C.", receiptType: "FACTURA", documentType: "RUC", billingAddress: "Av. Principal 100", billingEmail: "pagos@ejemplo.com", billingContact: "Rosa Salas", countryId: 1 });
  });

  it("DNI → boleta a nombre de la persona", () => {
    const billing = buildManualPaymentBillingFromInput({ tipoDocumento: "DNI", numeroDocumento: "72183002", razonSocial: "Max Ichajaya", direccionFiscal: "Av. Uno 123", responsable: "Max Ichajaya", emailFacturacion: "max@ejemplo.com" }, 11, null);
    expect(billing).toMatchObject({ receiptType: "BOLETA", documentType: "DNI", taxId: "72183002", businessName: "Max Ichajaya" });
  });
});
