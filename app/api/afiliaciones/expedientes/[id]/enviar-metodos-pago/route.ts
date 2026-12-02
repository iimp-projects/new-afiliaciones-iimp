import { NextRequest, NextResponse } from "next/server";
import { canManageApplicantNotifications } from "@/modules/afiliaciones/expedientes/Utils/applicantNotificationPermissions";
import { IncorporationPaymentRequestEmailService } from "@/modules/afiliaciones/payments/Services/IncorporationPaymentRequestEmailService";
import { apiAuthorizationStatus, requireApiPermission } from "@/modules/auth/context/api-authorization";
import { paymentRequestErrorResponse } from "@/modules/afiliaciones/payments/Utils/paymentRequestResponses";

export const runtime = "nodejs";

const SEND_FAILED_MESSAGE = "No se pudo enviar el correo con los métodos de pago manual.";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const currentUser = await requireApiPermission("update", "applications");
    if (!canManageApplicantNotifications(currentUser.role.slug)) {
      return NextResponse.json({ success: false, error: "No autorizado." }, { status: 403 });
    }

    const { id } = await params;
    const applicationId = Number(id);
    if (!Number.isSafeInteger(applicationId) || applicationId < 1) {
      return NextResponse.json({ success: false, error: "Expediente inválido." }, { status: 400 });
    }

    const result = await new IncorporationPaymentRequestEmailService().sendIfEligible(
      applicationId,
      { forceResend: true, mode: "MANUAL_PAYMENT_METHODS" },
    );
    if (!result.sent) {
      const mapped = paymentRequestErrorResponse(result.reason, SEND_FAILED_MESSAGE);
      return NextResponse.json(
        { success: false, code: result.reason ?? "UNKNOWN", error: mapped.message },
        { status: mapped.status },
      );
    }

    return NextResponse.json({
      success: true,
      message: "Se envió el correo de métodos de pago manual al postulante.",
    });
  } catch (error: unknown) {
    console.error("[SendPaymentMethods Error]:", error);
    const status = apiAuthorizationStatus(error, 500);
    return NextResponse.json(
      { success: false, error: status < 500 ? "No autorizado." : "No se pudo enviar el correo de métodos de pago manual." },
      { status },
    );
  }
}
