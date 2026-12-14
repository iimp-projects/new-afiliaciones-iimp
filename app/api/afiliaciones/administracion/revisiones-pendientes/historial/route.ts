import { NextRequest, NextResponse } from "next/server";
import { apiAuthorizationStatus, requireApiPermission } from "@/modules/auth/context/api-authorization";
import {
  isPendingReviewArea,
  PendingReviewNotificationService,
} from "@/modules/afiliaciones/expedientes/Services/PendingReviewNotificationService";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    await requireApiPermission("read", "applications");
    const params = request.nextUrl.searchParams;
    const areaParam = params.get("area");
    if (areaParam && areaParam !== "TODAS" && !isPendingReviewArea(areaParam)) {
      return NextResponse.json({ success: false, error: "Área inválida." }, { status: 400 });
    }
    const pageParam = params.get("page");
    const page = pageParam && /^\d+$/.test(pageParam) ? Number(pageParam) : 1;
    const applicationIdParam = params.get("applicationId");
    const applicationId = applicationIdParam && /^\d+$/.test(applicationIdParam) ? Number(applicationIdParam) : undefined;
    const result = await new PendingReviewNotificationService().listHistory({
      search: params.get("search") ?? undefined,
      area: areaParam && isPendingReviewArea(areaParam) ? areaParam : undefined,
      applicationId,
      dateFrom: params.get("dateFrom") ?? undefined,
      dateTo: params.get("dateTo") ?? undefined,
      page,
    });
    return NextResponse.json({ success: true, ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch (error: unknown) {
    console.error("[PendingReviews History Error]:", error);
    const status = apiAuthorizationStatus(error, 500);
    return NextResponse.json(
      { success: false, error: status < 500 ? "No autorizado." : "No se pudo cargar el historial de envíos." },
      { status },
    );
  }
}
