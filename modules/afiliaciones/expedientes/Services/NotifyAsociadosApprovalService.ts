import { prisma } from "@/lib/prisma";
import { MailService } from "@/modules/shared/Services/MailService";
import { getAppBaseUrl } from "@/lib/config/env";
import { emailLayout } from "@/modules/shared/Email/EmailLayout";
import { emailCta, emailInfoBox } from "@/modules/shared/Email/EmailComponents";
import { escapeHtml } from "@/modules/shared/Email/EmailEscaping";

/**
 * Destinatarios internos que deben revisar el expediente cuando Atención al
 * Asociado registra su aprobación. Se envían a ambos en el campo "Para".
 */
const REVIEW_RECIPIENTS = ["lesly.alvarado@iimp.org.pe", "asistente.sig@iimp.org.pe"] as const;

/**
 * Avisa por correo que un expediente fue aprobado por el área de Asociados y
 * queda pendiente de revisión. No lanza por datos faltantes: el envío se
 * dispara después de confirmar la transacción y no debe bloquearla.
 */
export class NotifyAsociadosApprovalService {
  constructor(private readonly mailService: MailService = new MailService()) {}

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

    const expedienteUrl = `${getAppBaseUrl()}/intranet/expedientes?applicationId=${applicationId}`;

    const html = emailLayout({
      category: "Atención al Asociado",
      title: "Aprobación pendiente de revisión",
      summary: "Un expediente fue aprobado por Atención al Asociado.",
      content: `<p>Estimados,</p><p>El expediente de <strong>${escapeHtml(postulanteName)}</strong> (Cód: ${escapeHtml(app.applicationCode)}) fue aprobado por <strong>Atención al Asociado</strong> y queda pendiente de revisión.</p>${emailInfoBox(`<strong>Detalle del expediente:</strong><ul><li><strong>Postulante:</strong> ${escapeHtml(postulanteName)}</li><li><strong>Código:</strong> ${escapeHtml(app.applicationCode)}</li><li><strong>Área:</strong> Atención al Asociado</li><li><strong>Aprobado por:</strong> ${escapeHtml(approverName)}</li></ul>`, "info")}${emailCta("REVISAR EXPEDIENTE", expedienteUrl)}`,
    });

    await this.mailService.sendMail({
      to: REVIEW_RECIPIENTS.join(", "),
      subject: `Aprobación pendiente de revisión - ${postulanteName}`,
      html,
    });
  }
}
