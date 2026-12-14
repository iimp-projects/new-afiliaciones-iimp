import { isValidBillingDocument } from "@/modules/afiliaciones/payments/Rules/BillingDocumentRules";
import type { AssociatePaymentProofSnapshot, AssociatePaymentSnapshot, AssociateRequestPayloadSnapshot, SiePaymentType } from "../Models/AssociateIntegration";
import { detectPaymentProofContentType, normalizePaymentProofBase64, PAYMENT_PROOF_MAX_BYTES } from "../Utils/paymentProof";

export class AssociatesPayloadValidationError extends Error { constructor(message: string) { super(message); this.name = "AssociatesPayloadValidationError"; } }

const LIMA_UTC_OFFSET_MS = 5 * 60 * 60 * 1000;
const MAX_OPERATION_LENGTH = 40;
const BILLING_FIELDS = ["TipoFacturacion", "TipDocFacturacion", "NumDocFacturacion", "RazonSocial", "ApellidoPaternoFact", "ApellidoMaternoFact", "NombresFact", "DirFacturacion", "NombreContactoFact", "CorreoContactoFact"] as const;

export class AssociatesPayloadMapper {
  map(snapshot: AssociateRequestPayloadSnapshot): AssociateRequestPayloadSnapshot {
    const payload = { ...snapshot, TipoDocumento: toSieDocumentType(snapshot.TipoDocumento), Tipo: affiliateType(snapshot.Tipo), Sexo: sex(snapshot.Sexo), servicios: snapshot.servicios.map(service) } as AssociateRequestPayloadSnapshot;
    if (!payload.NumDocumento.trim() || !payload.Nombres.trim() || !payload.ApellidoPaterno.trim() || !payload.ApellidoMaterno.trim() || !payload.Direccion.trim() || !payload.Telefono.trim() || !payload.Email.trim()) throw new AssociatesPayloadValidationError("El snapshot no contiene todos los datos obligatorios del socio para alta.");
    if (payload.Sexo === undefined) delete (payload as { Sexo?: "M" | "F" }).Sexo;
    validateServices(payload);
    validateSingleCurrency(payload.servicios);
    if (totalMinor(payload.servicios) > 0) {
      validateBilling(payload);
      const pago = validatePayment(payload);
      return { ...payload, Operacion: payload.Operacion as "PAGO_PASARELA" | "PAGO_MANUAL", Pago: pago };
    }
    // Operaciones completamente gratuitas no envían Operacion, Pago ni facturación.
    return stripPaidFields(payload);
  }
}

/** Maps the same supported local document types used by the SIE payload contract. */
export function toSieDocumentType(value: unknown): "1" | "4" | "7" { const map: Record<string, "1" | "4" | "7"> = { DNI: "1", CE: "4", PASSPORT: "7", "1": "1", "4": "4", "7": "7" }; const mapped = typeof value === "string" ? map[value] : undefined; if (!mapped) throw new AssociatesPayloadValidationError("Tipo de documento del asociado no soportado para V1."); return mapped; }
function affiliateType(value: unknown): "A" | "E" { const map: Record<string, "A" | "E"> = { ACTIVE: "A", STUDENT: "E", A: "A", E: "E" }; const mapped = typeof value === "string" ? map[value] : undefined; if (!mapped) throw new AssociatesPayloadValidationError("Tipo de asociado no soportado para V1."); return mapped; }
function sex(value: unknown): "M" | "F" | undefined { return value === "MALE" || value === "M" ? "M" : value === "FEMALE" || value === "F" ? "F" : undefined; }
function service(value: AssociateRequestPayloadSnapshot["servicios"][number]) { if (!(value.concepto === "INSCRIPCION" || value.concepto === "CUOTA") || !Number.isInteger(value.anno) || value.anno < 2000 || value.anno > 9999 || (value.moneda !== "S/" && value.moneda !== "US$") || !Number.isFinite(value.monto) || value.monto < 0 || (value.monto === 0 && !value.cortesia)) throw new AssociatesPayloadValidationError("El snapshot contiene un servicio inválido."); return value; }
function validateSingleCurrency(servicios: AssociateRequestPayloadSnapshot["servicios"]) {
  if (servicios.length === 0) return;
  const currency = servicios[0].moneda;
  if (servicios.some((item) => item.moneda !== currency)) throw new AssociatesPayloadValidationError("Todos los servicios deben tener la misma moneda.");
}
function validateServices(payload: AssociateRequestPayloadSnapshot) {
  if (payload.servicios.length === 0) throw new AssociatesPayloadValidationError("La solicitud debe contener al menos un servicio.");
  const inscriptions = payload.servicios.filter((item) => item.concepto === "INSCRIPCION");
  const cuotas = payload.servicios.filter((item) => item.concepto === "CUOTA");
  // El contrato admite: solo cuotas (renovación/deuda), o una inscripción + cuotas.
  if (inscriptions.length > 1) throw new AssociatesPayloadValidationError("La solicitud no puede incluir más de una inscripción.");
  if (inscriptions.length === 0 && cuotas.length === 0) throw new AssociatesPayloadValidationError("La solicitud no contiene cuotas válidas.");
  if (inscriptions.length === 1 && cuotas.length === 0 && payload.Tipo !== "E") throw new AssociatesPayloadValidationError("La inscripción debe acompañarse de al menos una cuota.");
  if (payload.Tipo === "E" && payload.servicios.some((item) => item.monto !== 0 || !item.cortesia)) throw new AssociatesPayloadValidationError("Estudiante V1 requiere servicios de cortesía con monto cero.");
}
function validateBilling(payload: AssociateRequestPayloadSnapshot) {
  const dir = payload.DirFacturacion?.trim();
  if (!dir) throw new AssociatesPayloadValidationError("La dirección de facturación es obligatoria cuando hay cobro.");
  if (payload.TipoFacturacion === "01") { if (payload.TipDocFacturacion !== "6" || !isValidBillingDocument("RUC", payload.NumDocFacturacion ?? "") || !payload.RazonSocial?.trim()) throw new AssociatesPayloadValidationError("Factura V1 requiere RUC válido y razón social."); return; }
  if (payload.TipoFacturacion !== "03") throw new AssociatesPayloadValidationError("Tipo de comprobante no soportado para V1.");
  if (payload.TipDocFacturacion === "0") {
    if (!payload.RazonSocial?.trim() || !/^[A-Za-z0-9]{1,20}$/.test(payload.NumDocFacturacion ?? "")) throw new AssociatesPayloadValidationError("Boleta de empresa extranjera requiere razón social y documento alfanumérico.");
    return;
  }
  const type = payload.TipDocFacturacion === "1" ? "DNI" : payload.TipDocFacturacion === "4" ? "CE" : payload.TipDocFacturacion === "7" ? "PASSPORT" : null;
  if (!type || !validPersonalDocument(type, payload.NumDocFacturacion ?? "") || !payload.ApellidoPaternoFact?.trim() || !payload.ApellidoMaternoFact?.trim() || !payload.NombresFact?.trim()) throw new AssociatesPayloadValidationError("Boleta V1 requiere documento personal y nombres desagregados.");
}
function validPersonalDocument(type: "DNI" | "CE" | "PASSPORT", value: string) { if (type === "DNI") return isValidBillingDocument("DNI", value); return /^[A-Za-z0-9]{1,15}$/.test(value); }

function totalMinor(servicios: AssociateRequestPayloadSnapshot["servicios"]): number {
  return servicios.reduce((acc, item) => acc + Math.round(item.monto * 100), 0);
}

/** Valida Operacion/Pago y respeta exactamente el contrato institucional 03-12-2026. */
function validatePayment(payload: AssociateRequestPayloadSnapshot): AssociatePaymentSnapshot {
  const operacion = payload.Operacion;
  if (operacion !== "PAGO_PASARELA" && operacion !== "PAGO_MANUAL") throw new AssociatesPayloadValidationError("Operacion es obligatoria cuando el total es mayor que 0: PAGO_PASARELA o PAGO_MANUAL.");
  const pago = payload.Pago;
  if (!pago || typeof pago !== "object") throw new AssociatesPayloadValidationError("Pago es obligatorio cuando el total es mayor que 0.");
  const numero = typeof pago.NumeroOperacion === "string" ? pago.NumeroOperacion.trim() : "";
  if (!numero || numero.length > MAX_OPERATION_LENGTH) throw new AssociatesPayloadValidationError("Pago.NumeroOperacion es obligatorio (hasta 40 caracteres).");
  const tipo = pago.TipoPago as unknown;
  if (!Number.isInteger(tipo) || (tipo as number) < 1 || (tipo as number) > 5) throw new AssociatesPayloadValidationError("Pago.TipoPago debe estar entre 1 y 4 (5 con PAGO_PASARELA).");
  if (operacion === "PAGO_MANUAL" && tipo === 5) throw new AssociatesPayloadValidationError("Pago.TipoPago no admite tarjeta de crédito con PAGO_MANUAL.");
  if (!isIsoCalendarDate(pago.Fecha)) throw new AssociatesPayloadValidationError("Pago.Fecha es obligatoria y no puede ser futura.");
  if (pago.Fecha > limaTodayYmd()) throw new AssociatesPayloadValidationError("Pago.Fecha es obligatoria y no puede ser futura.");
  const comprobante = validateComprobante(pago.Comprobante);
  const pdfReference = typeof pago.pdfReference === "string" && pago.pdfReference.trim() ? pago.pdfReference.trim() : undefined;
  return {
    NumeroOperacion: numero,
    TipoPago: tipo as SiePaymentType,
    Fecha: pago.Fecha,
    ...(comprobante ? { Comprobante: comprobante } : {}),
    ...(pdfReference ? { pdfReference } : {}),
  };
}

function validateComprobante(value: unknown): AssociatePaymentProofSnapshot | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) throw new AssociatesPayloadValidationError("Pago.Comprobante debe incluir NombreArchivo y ContenidoBase64.");
  const proof = value as { NombreArchivo?: unknown; ContenidoBase64?: unknown };
  const nombre = typeof proof.NombreArchivo === "string" ? proof.NombreArchivo.trim() : "";
  if (!nombre) throw new AssociatesPayloadValidationError("Pago.Comprobante.NombreArchivo es obligatorio.");
  if (typeof proof.ContenidoBase64 !== "string" || !proof.ContenidoBase64.trim()) throw new AssociatesPayloadValidationError("Pago.Comprobante.ContenidoBase64 es obligatorio.");
  const normalized = normalizePaymentProofBase64(proof.ContenidoBase64);
  if (!normalized) throw new AssociatesPayloadValidationError("Pago.Comprobante.ContenidoBase64 no es un Base64 válido.");
  const buffer = Buffer.from(normalized, "base64");
  if (buffer.length === 0) throw new AssociatesPayloadValidationError("Pago.Comprobante.ContenidoBase64 no es un Base64 válido.");
  if (buffer.length > PAYMENT_PROOF_MAX_BYTES) throw new AssociatesPayloadValidationError("Pago.Comprobante no puede superar los 5 MB.");
  if (!detectPaymentProofContentType(buffer)) throw new AssociatesPayloadValidationError("Pago.Comprobante debe ser un PDF, JPG o PNG válido.");
  return { NombreArchivo: nombre, ContenidoBase64: normalized };
}

function stripPaidFields(payload: AssociateRequestPayloadSnapshot): AssociateRequestPayloadSnapshot {
  const clean = { ...payload };
  delete clean.Operacion;
  delete clean.Pago;
  for (const field of BILLING_FIELDS) delete clean[field];
  return clean;
}

function isIsoCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Fecha de hoy (America/Lima, sin DST) en formato AAAA-MM-DD. */
function limaTodayYmd(): string {
  return new Date(Date.now() - LIMA_UTC_OFFSET_MS).toISOString().slice(0, 10);
}
