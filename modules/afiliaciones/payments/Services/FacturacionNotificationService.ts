import { prisma } from "@/lib/prisma";
import { MailService } from "@/modules/shared/Services/MailService";
import { emailLayout } from "@/modules/shared/Email/EmailLayout";
import { escapeHtml } from "@/modules/shared/Email/EmailEscaping";
import { paymentMethodLabel } from "../Models/PaymentMethod";

const TEST_RECIPIENT = "sistemas.ia.iimp@gmail.com";
const CONTACT_EMAIL = "asociados@iimp.org.pe";

export type FacturacionNotificationResult = { sent: boolean; pendingConfiguration?: boolean };

function env(): string {
  return (process.env.PAYMENT_ENVIRONMENT ?? "").trim().toUpperCase();
}

/** Destinatario configurable; en LOCAL/QA siempre la cuenta de pruebas. */
export function resolveFacturacionRecipient(): string | null {
  if (env() !== "PRODUCTION") return TEST_RECIPIENT;
  const configured = (process.env.FACTURACION_NOTIFICATION_EMAIL ?? "").trim();
  return configured || null;
}

function money(value: number, currency: string): string {
  return new Intl.NumberFormat("es-PE", { style: "currency", currency, minimumFractionDigits: 2 }).format(value);
}

function row(label: string, value: string | null | undefined): string {
  if (!value) return "";
  return `<tr><td style="padding:6px 10px 6px 0;color:#667085;font-size:12px;vertical-align:top;">${escapeHtml(label)}</td><td style="padding:6px 0;color:#18253a;font-size:13px;font-weight:bold;">${escapeHtml(value)}</td></tr>`;
}

/**
 * Notificación a Facturación para que emita el comprobante de un pago manual
 * (PAGO_MANUAL). Reutiliza MailService (redirección central por ambiente).
 * En PRODUCCIÓN requiere FACTURACION_NOTIFICATION_EMAIL; si falta, no envía a
 * una dirección inventada y deja la tarea como pendiente de configuración.
 */
export class FacturacionNotificationService {
  constructor(private readonly mail: MailService = new MailService()) {}

  async sendIfNeeded(paymentId: number): Promise<FacturacionNotificationResult> {
    const payment = await prisma.payment.findUnique({
      where: { id: paymentId },
      select: {
        id: true, applicationId: true, personId: true, status: true, gateway: true, paymentMethod: true, paymentBrand: true, paymentChannel: true, gatewayPayload: true,
        transactionId: true, totalAmount: true, registrationAmount: true, membershipFeeAmount: true, currency: true, paymentDate: true,
        quotaDetails: { select: { year: true, amount: true, voucher: true } },
        person: {
          select: {
            documentType: true, documentNumber: true,
            firstName: true, paternalLastName: true, maternalLastName: true,
            associateCode: true, sieAssociateRecords: { orderBy: { id: "asc" }, take: 1, select: { externalCode: true } },
          },
        },
        billing: { select: { receiptType: true, documentType: true, taxId: true, businessName: true, billingAddress: true, billingEmail: true, billingContact: true } },
        application: {
          select: {
            applicationCode: true, documentType: true, documentNumber: true, email: true, phone: true,
            person: { select: { firstName: true, paternalLastName: true, maternalLastName: true, associateCode: true, sieAssociateRecords: { orderBy: { id: "asc" }, take: 1, select: { externalCode: true } } } },
          },
        },
      },
    });
    if (!payment) return { sent: false };

    let voucher: number | null = null;
    if (payment.applicationId != null && payment.application) {
      const integration = await prisma.associateIntegration.findUnique({ where: { applicationId: payment.applicationId }, select: { operation: true, status: true, externalVoucher: true } });
      if (integration?.operation !== "PAGO_MANUAL" || !integration.externalVoucher) return { sent: false };
      voucher = integration.externalVoucher;
    } else if (payment.personId != null) {
      const payload = payment.gatewayPayload && typeof payment.gatewayPayload === "object" && !Array.isArray(payment.gatewayPayload)
        ? payment.gatewayPayload as Record<string, unknown>
        : {};
      voucher = typeof payload.voucher === "number" ? payload.voucher : payment.quotaDetails.find((detail) => detail.voucher != null)?.voucher ?? null;
      if (payment.paymentChannel !== "MANUAL_QUOTA" || voucher == null) return { sent: false };
    } else {
      return { sent: false };
    }

    const recipient = resolveFacturacionRecipient();
    if (!recipient) {
      console.warn("[FACTURACION_NOTIFICATION] FACTURACION_NOTIFICATION_EMAIL no configurado; tarea pendiente.", { paymentId });
      return { sent: false, pendingConfiguration: true };
    }

    const person = payment.application?.person ?? payment.person;
    const fullName = [person?.firstName, person?.paternalLastName, person?.maternalLastName].filter(Boolean).join(" ").trim();
    const code = person?.sieAssociateRecords[0]?.externalCode ?? person?.associateCode ?? "—";
    const documentType = payment.application?.documentType ?? payment.person?.documentType ?? "";
    const documentNumber = payment.application?.documentNumber ?? payment.person?.documentNumber ?? "";
    const quotaYears = [...new Set(payment.quotaDetails.map((detail) => detail.year))].sort((a, b) => a - b);
    const concepts = quotaYears.length > 0
      ? `Cuotas ${quotaYears.join(", ")}`
      : [
          payment.registrationAmount != null ? `Inscripción ${money(payment.registrationAmount.toNumber(), payment.currency)}` : null,
          payment.membershipFeeAmount != null ? `Cuota ${money(payment.membershipFeeAmount.toNumber(), payment.currency)}` : null,
        ].filter(Boolean).join(" · ");

    const content = `
      <p style="margin:0 0 12px;">Estimados,</p>
      <p style="margin:0 0 14px;">Se ha registrado un pago manual de un asociado del IIMP y se solicita gestionar la emisión del comprobante correspondiente.</p>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;">
        ${row("Asociado", fullName)}
        ${row("Código institucional", String(code))}
        ${row("Documento", `${documentType} ${documentNumber}`.trim())}
        ${row("Conceptos", concepts)}
        ${row("Importe", money(payment.totalAmount.toNumber(), payment.currency))}
        ${row("Fecha de pago", payment.paymentDate ? new Intl.DateTimeFormat("es-PE", { dateStyle: "long" }).format(payment.paymentDate) : null)}
        ${row("Medio de pago", paymentMethodLabel(payment.paymentMethod, payment.paymentBrand))}
        ${row("Referencia bancaria", payment.transactionId)}
        ${row("Voucher institucional", String(voucher))}
        ${row("Comprobante solicitado", payment.billing?.receiptType === "FACTURA" ? "Factura" : "Boleta")}
        ${row("Doc. facturación", payment.billing ? `${payment.billing.documentType ?? ""} ${payment.billing.taxId}` : null)}
        ${row("Razón social / nombre", payment.billing?.businessName)}
        ${row("Dirección de facturación", payment.billing?.billingAddress)}
        ${row("Contacto de facturación", payment.billing?.billingContact)}
        ${row("Correo de facturación", payment.billing?.billingEmail)}
      </table>
      <p style="margin:16px 0 0;color:#667085;font-size:12px;line-height:18px;">El comprobante se encuentra pendiente de emisión. La evidencia bancaria está disponible en el expediente del pago y por los canales internos autorizados.</p>
      <p style="margin:18px 0 0;padding-top:14px;border-top:1px solid #e8e2d8;color:#667085;font-size:12px;">Sistema de Afiliaciones IIMP · ${escapeHtml(CONTACT_EMAIL)}</p>
    `;

    const html = emailLayout({
      category: "Solicitud de comprobante",
      title: "Solicitud de emisión de comprobante",
      summary: `Asociado ${code} · Voucher ${voucher}`,
      content,
      maxWidth: 600,
    });

    await this.mail.sendMail({
      to: recipient,
      subject: `Solicitud de emisión de comprobante – Asociado ${code} – Voucher ${voucher}`,
      html,
    });
    return { sent: true };
  }
}
