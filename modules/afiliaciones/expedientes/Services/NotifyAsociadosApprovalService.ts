import { prisma } from "@/lib/prisma";
import { MailService } from "@/modules/shared/Services/MailService";
import { getAppBaseUrl } from "@/lib/config/env";
import { emailLayout } from "@/modules/shared/Email/EmailLayout";
import { emailCta, emailInfoBox } from "@/modules/shared/Email/EmailComponents";
import { escapeHtml } from "@/modules/shared/Email/EmailEscaping";
import { documentTypeLabel } from "@/modules/shared/Utils/documentType";
import { PENDING_REVIEW_AREA_LABELS, PENDING_REVIEW_RECIPIENTS, type PendingReviewArea } from "../Utils/pendingReviewRecipients";
export type { PendingReviewArea } from "../Utils/pendingReviewRecipients";

/**
 * Destinatarios internos que deben revisar el expediente cuando Atención al
 * Asociado registra su aprobación. Se envían a ambos en el campo "Para".
 */
export const REVIEW_RECIPIENTS = ["lesly.alvarado@iimp.org.pe", "asistente.sig@iimp.org.pe"] as const;

/**
 * Avisa por correo que un expediente fue aprobado por el área de Asociados y
 * queda pendiente de revisión. No lanza por datos faltantes: el envío se
 * dispara después de confirmar la transacción y no debe bloquearla.
 */

export class NotifyAsociadosApprovalService {
  constructor(private readonly mailService: MailService = new MailService()) {}

  async executePendingReview(applicationId: number, area: PendingReviewArea, _sentBy?: string, recipients?: string[]): Promise<void> {
    const app = await prisma.membershipApplication.findUnique({
      where: { id: applicationId },
      include: { person: true },
    });
    if (!app) return;

    const areaLabel = PENDING_REVIEW_AREA_LABELS[area];
    const targetRecipients = recipients && recipients.length > 0 ? recipients : [...PENDING_REVIEW_RECIPIENTS[area]];
    const postulanteName = `${app.person?.firstName ?? ""} ${app.person?.paternalLastName ?? ""}`.trim() || "Postulante";
    const documentLabel = documentTypeLabel(app.documentType);
    const documentNumber = app.documentNumber ?? "";
    const expedienteUrl = `${getAppBaseUrl()}/intranet/expedientes?applicationId=${applicationId}`;

    const html = emailLayout({
      category: areaLabel,
      title: "Revisión pendiente",
      summary: `Un expediente está pendiente de revisión por ${areaLabel}.`,
      content: `<p>Estimados,</p><p>El expediente de <strong>${escapeHtml(postulanteName)}</strong> (Documento: ${escapeHtml(documentLabel)} ${escapeHtml(documentNumber)}) está pendiente de revisión por <strong>${escapeHtml(areaLabel)}</strong>.</p>${emailInfoBox(`<strong>Detalle del expediente:</strong><ul><li><strong>Postulante:</strong> ${escapeHtml(postulanteName)}</li><li><strong>Documento:</strong> ${escapeHtml(documentLabel)} ${escapeHtml(documentNumber)}</li><li><strong>Área pendiente:</strong> ${escapeHtml(areaLabel)}</li></ul>`, "info")}${emailCta("REVISAR EXPEDIENTE", expedienteUrl)}`,
    });

    await this.mailService.sendMail({
      to: targetRecipients.join(", "),
      subject: `Revisión pendiente de ${areaLabel} - ${postulanteName}`,
      html,
    });
  }

  async execute(applicationId: number): Promise<void> {
    const app = await prisma.membershipApplication.findUnique({
      where: { id: applicationId },
      include: {
        person: true,
        validations: {
          include: { department: true, validatedBy: { include: { person: true } } },
        },
      },
    });
    if (!app) return;

    const asociados = app.validations.find((validation) => validation.department?.code === "ASOCIADOS");
    const approver = asociados?.validatedBy?.person;
    const approverName = approver
      ? `${approver.firstName} ${approver.paternalLastName}`.trim()
      : "Atención al Asociado";
    const postulanteName = `${app.person?.firstName ?? ""} ${app.person?.paternalLastName ?? ""}`.trim() || "Postulante";
    const documentLabel = documentTypeLabel(app.documentType);
    const documentNumber = app.documentNumber ?? "";

    const expedienteUrl = `${getAppBaseUrl()}/intranet/expedientes?applicationId=${applicationId}`;

    const html = emailLayout({
      category: "Atención al Asociado",
      title: "Aprobación pendiente de revisión",
      summary: "Un expediente fue aprobado por Atención al Asociado.",
      content: `<p>Estimados,</p><p>El expediente de <strong>${escapeHtml(postulanteName)}</strong> (Documento: ${escapeHtml(documentLabel)} ${escapeHtml(documentNumber)}) fue aprobado por <strong>Atención al Asociado</strong> y queda pendiente de revisión.</p>${emailInfoBox(`<strong>Detalle del expediente:</strong><ul><li><strong>Postulante:</strong> ${escapeHtml(postulanteName)}</li><li><strong>Documento:</strong> ${escapeHtml(documentLabel)} ${escapeHtml(documentNumber)}</li><li><strong>Área:</strong> Atención al Asociado</li><li><strong>Aprobado por:</strong> ${escapeHtml(approverName)}</li></ul>`, "info")}${emailCta("REVISAR EXPEDIENTE", expedienteUrl)}`,
    });

    await this.mailService.sendMail({
      to: REVIEW_RECIPIENTS.join(", "),
      subject: `Aprobación pendiente de revisión - ${postulanteName}`,
      html,
    });
  }
}
