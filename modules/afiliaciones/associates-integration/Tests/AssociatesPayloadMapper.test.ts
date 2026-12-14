import { describe, expect, it } from "vitest";
import { AssociatesPayloadMapper, AssociatesPayloadValidationError } from "../Mappers/AssociatesPayloadMapper";
import type { AssociateRequestPayloadSnapshot } from "../Models/AssociateIntegration";

const base = (): AssociateRequestPayloadSnapshot => ({ Operacion: "PAGO_PASARELA", Pago: { NumeroOperacion: "OP-1", TipoPago: 5, Fecha: "2026-01-05" }, TipoDocumento: "1", NumDocumento: "72183002", Tipo: "A", Nombres: "Max", ApellidoPaterno: "Ichijaya", ApellidoMaterno: "Sanchez", Direccion: "Av. Costa Azul", Telefono: "987654321", Email: "max@example.com", TipoFacturacion: "03", TipDocFacturacion: "1", NumDocFacturacion: "72183002", ApellidoPaternoFact: "Ichijaya", ApellidoMaternoFact: "Sanchez", NombresFact: "Max", DirFacturacion: "Av. Costa Azul", servicios: [{ concepto: "INSCRIPCION", anno: 2026, moneda: "S/", monto: 150, cortesia: false }, { concepto: "CUOTA", anno: 2026, moneda: "S/", monto: 150, cortesia: false }] });

describe("AssociatesPayloadMapper", () => {
  const mapper = new AssociatesPayloadMapper();
  it("acepta y preserva DNI, CE y PASSPORT; rechaza OTHER", () => {
    expect(mapper.map(base()).TipoDocumento).toBe("1");
    expect(mapper.map({ ...base(), TipoDocumento: "4" }).TipoDocumento).toBe("4");
    expect(mapper.map({ ...base(), TipoDocumento: "7", TipDocFacturacion: "7", NumDocFacturacion: "P123", servicios: [{ concepto: "INSCRIPCION", anno: 2026, moneda: "S/", monto: 0, cortesia: true }, { concepto: "CUOTA", anno: 2026, moneda: "S/", monto: 0, cortesia: true }] }).TipoDocumento).toBe("7");
    expect(() => mapper.map({ ...base(), TipoDocumento: "OTHER" as never })).toThrow(AssociatesPayloadValidationError);
  });
  it("mapea valores internos semánticos y omite sexo no soportado", () => {
    expect(mapper.map({ ...base(), TipoDocumento: "DNI" as never, Tipo: "ACTIVE" as never, Sexo: "MALE" as never })).toMatchObject({ TipoDocumento: "1", Tipo: "A", Sexo: "M" });
    expect(mapper.map({ ...base(), Sexo: "OTHER" as never }).Sexo).toBeUndefined();
    expect(mapper.map({ ...base(), Sexo: "FEMALE" as never }).Sexo).toBe("F");
  });
  it("valida factura RUC, boleta personal y servicios", () => {
    expect(mapper.map({ ...base(), TipoFacturacion: "01", TipDocFacturacion: "6", NumDocFacturacion: "20107972090", RazonSocial: "Empresa", ApellidoPaternoFact: undefined, ApellidoMaternoFact: undefined, NombresFact: undefined })).toMatchObject({ TipoFacturacion: "01", TipDocFacturacion: "6" });
    expect(() => mapper.map({ ...base(), TipoFacturacion: "01", TipDocFacturacion: "1" })).toThrow(AssociatesPayloadValidationError);
    expect(() => mapper.map({ ...base(), servicios: [{ concepto: "CUOTA", anno: 2026, moneda: "S/", monto: 0, cortesia: false }] })).toThrow(AssociatesPayloadValidationError);
    expect(() => mapper.map({ ...base(), Email: "" })).toThrow(AssociatesPayloadValidationError);
  });

  it("exige Operacion cuando el total es mayor a cero", () => {
    const { Operacion: _operacion, ...withoutOperacion } = base();
    expect(() => mapper.map(withoutOperacion as AssociateRequestPayloadSnapshot)).toThrow(/Operacion es obligatoria/);
  });
  it("exige Pago, NumeroOperacion, TipoPago y Fecha válidos", () => {
    expect(() => mapper.map({ ...base(), Pago: undefined })).toThrow(/Pago es obligatorio/);
    expect(() => mapper.map({ ...base(), Pago: { ...base().Pago!, NumeroOperacion: "  " } })).toThrow(/NumeroOperacion/);
    expect(() => mapper.map({ ...base(), Pago: { ...base().Pago!, NumeroOperacion: "x".repeat(41) } })).toThrow(/NumeroOperacion/);
    expect(() => mapper.map({ ...base(), Pago: { ...base().Pago!, TipoPago: 6 as never } })).toThrow(/TipoPago/);
    expect(() => mapper.map({ ...base(), Pago: { ...base().Pago!, Fecha: "2099-01-01" } })).toThrow(/Fecha/);
    expect(() => mapper.map({ ...base(), Pago: { ...base().Pago!, Fecha: "2026-02-30" } })).toThrow(/Fecha/);
  });
  it("rechaza PAGO_MANUAL con tarjeta (TipoPago 5) y acepta 1..4", () => {
    expect(() => mapper.map({ ...base(), Operacion: "PAGO_MANUAL", Pago: { ...base().Pago!, TipoPago: 5 } })).toThrow(/PAGO_MANUAL/);
    expect(mapper.map({ ...base(), Operacion: "PAGO_MANUAL", Pago: { ...base().Pago!, TipoPago: 1 } })).toMatchObject({ Operacion: "PAGO_MANUAL", Pago: { TipoPago: 1 } });
  });
  it("no envía Operacion, Pago ni facturación en operaciones gratuitas", () => {
    const free = mapper.map({ ...base(), Tipo: "E", servicios: [{ concepto: "INSCRIPCION", anno: 2026, moneda: "S/", monto: 0, cortesia: true }, { concepto: "CUOTA", anno: 2026, moneda: "S/", monto: 0, cortesia: true }] });
    expect(free.Operacion).toBeUndefined();
    expect(free.Pago).toBeUndefined();
    expect(free.TipoFacturacion).toBeUndefined();
    expect(free.DirFacturacion).toBeUndefined();
    expect(free.servicios.every((s) => s.monto === 0 && s.cortesia)).toBe(true);
  });
  it("acepta Pago.Comprobante PDF/JPG/PNG en Base64 y normaliza prefijo data URL", () => {
    const pdf = Buffer.from("%PDF-1.4\ncontenido").toString("base64");
    expect(mapper.map({ ...base(), Operacion: "PAGO_MANUAL", Pago: { ...base().Pago!, TipoPago: 1, Comprobante: { NombreArchivo: "voucher.pdf", ContenidoBase64: pdf } } }).Pago?.Comprobante).toEqual({ NombreArchivo: "voucher.pdf", ContenidoBase64: pdf });
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString("base64");
    expect(mapper.map({ ...base(), Operacion: "PAGO_MANUAL", Pago: { ...base().Pago!, TipoPago: 1, Comprobante: { NombreArchivo: "voucher.jpg", ContenidoBase64: `data:image/jpeg;base64,${jpg}` } } }).Pago?.Comprobante?.ContenidoBase64).toBe(jpg);
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("png")]).toString("base64");
    expect(mapper.map({ ...base(), Operacion: "PAGO_MANUAL", Pago: { ...base().Pago!, TipoPago: 1, Comprobante: { NombreArchivo: "voucher.png", ContenidoBase64: png } } }).Pago?.Comprobante?.NombreArchivo).toBe("voucher.png");
    expect(mapper.map({ ...base(), Operacion: "PAGO_MANUAL", Pago: { ...base().Pago!, TipoPago: 1, Comprobante: { NombreArchivo: "voucher.pdf", ContenidoBase64: pdf }, pdfReference: "https://storage.example/voucher.pdf" } }).Pago?.pdfReference).toBe("https://storage.example/voucher.pdf");
  });
  it("rechaza Pago.Comprobante inválido (campos, Base64, tipo o tamaño)", () => {
    const pdf = Buffer.from("%PDF-1.4\n").toString("base64");
    expect(() => mapper.map({ ...base(), Operacion: "PAGO_MANUAL", Pago: { ...base().Pago!, TipoPago: 1, Comprobante: { NombreArchivo: " ", ContenidoBase64: pdf } } })).toThrow(/Comprobante/);
    expect(() => mapper.map({ ...base(), Operacion: "PAGO_MANUAL", Pago: { ...base().Pago!, TipoPago: 1, Comprobante: { NombreArchivo: "voucher.pdf", ContenidoBase64: "" } } })).toThrow(/Comprobante/);
    expect(() => mapper.map({ ...base(), Operacion: "PAGO_MANUAL", Pago: { ...base().Pago!, TipoPago: 1, Comprobante: { NombreArchivo: "voucher.pdf", ContenidoBase64: "no-es-base64" } } })).toThrow(/Comprobante/);
    const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP")]).toString("base64");
    expect(() => mapper.map({ ...base(), Operacion: "PAGO_MANUAL", Pago: { ...base().Pago!, TipoPago: 1, Comprobante: { NombreArchivo: "voucher.webp", ContenidoBase64: webp } } })).toThrow(/Comprobante/);
    const bigPdf = Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(5 * 1024 * 1024)]).toString("base64");
    expect(() => mapper.map({ ...base(), Operacion: "PAGO_MANUAL", Pago: { ...base().Pago!, TipoPago: 1, Comprobante: { NombreArchivo: "grande.pdf", ContenidoBase64: bigPdf } } })).toThrow(/Comprobante/);
  });
  it("admite US$ sin conversión y rechaza monedas mezcladas", () => {
    const usd = mapper.map({ ...base(), servicios: [{ concepto: "CUOTA", anno: 2026, moneda: "US$", monto: 150, cortesia: false }] });
    expect(usd.servicios[0].moneda).toBe("US$");
    expect(() => mapper.map({ ...base(), servicios: [{ concepto: "CUOTA", anno: 2025, moneda: "S/", monto: 150, cortesia: false }, { concepto: "CUOTA", anno: 2026, moneda: "US$", monto: 150, cortesia: false }] })).toThrow(/misma moneda/);
  });
});
