export interface PaymentRequestErrorResponse {
  status: number;
  message: string;
}

export const PAYMENT_REQUEST_ERROR_RESPONSES: Readonly<Record<string, PaymentRequestErrorResponse>> = {
  NOT_FOUND: { status: 404, message: "Solicitud no encontrada." },
  DELETED: { status: 409, message: "La solicitud no está disponible." },
  NOT_READY_FOR_PAYMENT: { status: 409, message: "El expediente aún no está apto para pago." },
  STUDENT_EXEMPT: { status: 409, message: "La modalidad Estudiante es gratuita." },
  INVALID_EMAIL: { status: 422, message: "El postulante no tiene un correo válido registrado." },
  ALREADY_PAID: { status: 409, message: "El postulante ya registra los pagos correspondientes." },
  AMOUNTS_UNAVAILABLE: { status: 503, message: "No se pudieron obtener los importes vigentes." },
  ASSETS_UNAVAILABLE: { status: 503, message: "No se pudieron preparar los recursos del correo." },
  NOTHING_TO_CHARGE: { status: 409, message: "No hay conceptos pendientes de pago." },
  DUPLICATE: { status: 409, message: "El correo ya fue enviado recientemente." },
  SEND_FAILED: { status: 502, message: "No se pudo enviar el correo." },
};

export function paymentRequestErrorResponse(
  reason: string | undefined,
  sendFailedMessage: string,
): PaymentRequestErrorResponse {
  if (reason === "SEND_FAILED") return { status: 502, message: sendFailedMessage };
  return PAYMENT_REQUEST_ERROR_RESPONSES[reason ?? ""] ?? { status: 409, message: sendFailedMessage };
}
