import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { canManageApplicantNotifications } from "@/modules/afiliaciones/expedientes/Utils/applicantNotificationPermissions";
import { IncorporationPaymentRequestEmailService } from "@/modules/afiliaciones/payments/Services/IncorporationPaymentRequestEmailService";
import { paymentRequestErrorResponse } from "@/modules/afiliaciones/payments/Utils/paymentRequestResponses";
import { apiAuthorizationStatus, requireApiPermission } from "@/modules/auth/context/api-authorization";

export const runtime = "nodejs";

const SEND_FAILED_MESSAGE = "No se pudo enviar el correo de pago en línea Niubiz.";

function parseApplicationId(value: string): number | null {
  const applicationId = Number(value);
  return Number.isSafeInteger(applicationId) && applicationId > 0 ? applicationId : null;
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const currentUser = await requireApiPermission("read", "applications");
    if (!canManageApplicantNotifications(currentUser.role.slug)) {
      return NextResponse.json({ success: false, error: "No autorizado." }, { status: 403 });
    }

    const applicationId = parseApplicationId((await params).id);
    if (!applicationId) {
      return NextResponse.json({ success: false, error: "Expediente inválido." }, { status: 400 });
    }

    const result = await new IncorporationPaymentRequestEmailService().preview(applicationId);
    if (!result.ok) {
      const mapped = paymentRequestErrorResponse(result.reason, SEND_FAILED_MESSAGE);
      return NextResponse.json(
        { success: false, code: result.reason, error: mapped.message },
        { status: mapped.status },
      );
    }

    return NextResponse.json({ success: true, data: result.preview });
  } catch (error: unknown) {
    console.error("[SendNiubizPaymentPreview Error]:", error);
    const status = apiAuthorizationStatus(error, 500);
    return NextResponse.json(
      { success: false, error: status < 500 ? "No autorizado." : "No se pudo consultar el saldo pendiente." },
      { status },
    );
  }
}

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const currentUser = await requireApiPermission("update", "applications");
    if (!canManageApplicantNotifications(currentUser.role.slug)) {
      return NextResponse.json({ success: false, error: "No autorizado." }, { status: 403 });
    }

    const applicationId = parseApplicationId((await params).id);
    if (!applicationId) {
      return NextResponse.json({ success: false, error: "Expediente inválido." }, { status: 400 });
    }

    const result = await new IncorporationPaymentRequestEmailService().sendIfEligible(applicationId, {
      forceResend: true,
      mode: "APPROVAL",
    });
    if (!result.sent) {
      const mapped = paymentRequestErrorResponse(result.reason, SEND_FAILED_MESSAGE);
      return NextResponse.json(
        { success: false, code: result.reason ?? "UNKNOWN", error: mapped.message },
        { status: mapped.status },
      );
    }

    try {
      await prisma.auditLog.create({
        data: {
          userId: currentUser.id,
          action: "PAYMENT_REQUEST_NIUBIZ_RESENT",
          entity: "MembershipApplication",
          entityId: String(applicationId),
          newValues: { channel: "NIUBIZ_ONLINE", result: "SENT" },
        },
      });
    } catch (error) {
      console.error("[SendNiubizPayment Error] No se pudo registrar la auditoría.", {
        applicationId,
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
    }

    return NextResponse.json({
      success: true,
      message: "Se envió el correo de pago en línea Niubiz al postulante.",
    });
  } catch (error: unknown) {
    console.error("[SendNiubizPayment Error]:", error);
    const status = apiAuthorizationStatus(error, 500);
    return NextResponse.json(
      { success: false, error: status < 500 ? "No autorizado." : SEND_FAILED_MESSAGE },
      { status },
    );
  }
}
