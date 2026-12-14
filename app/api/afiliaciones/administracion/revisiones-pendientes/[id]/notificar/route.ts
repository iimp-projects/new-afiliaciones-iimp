import { NextRequest, NextResponse } from "next/server";
import { apiAuthorizationStatus, requireApiPermission } from "@/modules/auth/context/api-authorization";
import {
  isPendingReviewArea,
  PendingReviewNotificationError,
  PendingReviewNotificationService,
} from "@/modules/afiliaciones/expedientes/Services/PendingReviewNotificationService";

export const runtime = "nodejs";

function parseRecipients(value: unknown): string[] | undefined | null {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) return null;
  return value as string[];
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const currentUser = await requireApiPermission("update", "applications");
    const { id } = await params;
    const applicationId = Number(id);
    if (!Number.isSafeInteger(applicationId) || applicationId < 1) {
      return NextResponse.json({ success: false, error: "Expediente inválido." }, { status: 400 });
    }
    const body = (await request.json().catch(() => null)) as { area?: unknown; recipients?: unknown } | null;
    if (!isPendingReviewArea(body?.area)) {
      return NextResponse.json({ success: false, error: "Debes indicar el área pendiente (LOGISTICA, ASOCIADOS o COMITE)." }, { status: 400 });
    }
    const recipients = parseRecipients(body?.recipients);
    if (recipients === null) {
      return NextResponse.json({ success: false, error: "Los destinatarios deben ser una lista de correos válidos." }, { status: 400 });
    }
    const actorName = `${currentUser.person.firstName} ${currentUser.person.paternalLastName}`.trim();
    await new PendingReviewNotificationService().notify(applicationId, body.area, actorName, "SINGLE", recipients);
    return NextResponse.json({ success: true, message: "Correo de revisión pendiente enviado correctamente." });
  } catch (error: unknown) {
    console.error("[PendingReviews Notify Error]:", error);
    if (error instanceof PendingReviewNotificationError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    const status = apiAuthorizationStatus(error, 500);
    return NextResponse.json(
      { success: false, error: status < 500 ? "No autorizado." : "No se pudo enviar el correo de revisión pendiente." },
      { status },
    );
  }
}
