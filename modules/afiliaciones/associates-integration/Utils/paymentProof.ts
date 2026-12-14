export const PAYMENT_PROOF_MAX_BYTES = 5 * 1024 * 1024;

export type PaymentProofContentType = "application/pdf" | "image/jpeg" | "image/png";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Reconoce PDF, JPG y PNG por contenido, no por extensión ni MIME declarado. */
export function detectPaymentProofContentType(buffer: Buffer): PaymentProofContentType | null {
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString("ascii") === "%PDF-") return "application/pdf";
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return "image/png";
  return null;
}

/** Normaliza Base64 (sin prefijo data:...;base64, ni espacios) y devuelve null si no es válido. */
export function normalizePaymentProofBase64(value: string): string | null {
  let payload = value.trim();
  if (/^data:[^,]*;base64,/i.test(payload)) payload = payload.replace(/^data:[^,]*;base64,/i, "");
  else if (/^data:/i.test(payload)) return null;
  payload = payload.replace(/\s+/g, "");
  if (!payload || payload.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) return null;
  return payload;
}
