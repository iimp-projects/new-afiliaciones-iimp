import { describe, expect, it } from "vitest";
import { toBillingDocumentType, toVoucherBilling } from "../Utils/voucherBilling";

const base = { numeroDocumento: "72183002", razonSocial: "Max Ichajaya", direccionFiscal: "Av. Uno 123", responsable: "Max Ichajaya", emailFacturacion: "max@ejemplo.com" };

describe("toVoucherBilling", () => {
  it("RUC → factura (01/6)", () => {
    expect(toVoucherBilling({ ...base, tipoDocumento: "RUC", numeroDocumento: "20100000001" })).toMatchObject({ tipoFacturacion: "01", tipDocFacturacion: "6", numDocFacturacion: "20100000001" });
  });
  it("documentos personales → boleta (03) con código correcto", () => {
    expect(toVoucherBilling({ tipoDocumento: "DNI", ...base })).toMatchObject({ tipoFacturacion: "03", tipDocFacturacion: "1" });
    expect(toVoucherBilling({ tipoDocumento: "CE", ...base })).toMatchObject({ tipoFacturacion: "03", tipDocFacturacion: "4" });
    expect(toVoucherBilling({ tipoDocumento: "PASSPORT", ...base })).toMatchObject({ tipoFacturacion: "03", tipDocFacturacion: "7" });
  });
  it("mapea el tipo de documento del expediente", () => {
    expect(toBillingDocumentType("DNI")).toBe("DNI");
    expect(toBillingDocumentType("CE")).toBe("CE");
    expect(toBillingDocumentType("PASSPORT")).toBe("PASSPORT");
    expect(toBillingDocumentType("OTHER")).toBe("DNI");
  });
});
