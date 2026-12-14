import { NextRequest, NextResponse } from "next/server";
import { apiAuthorizationStatus, requireApiPermission } from "@/modules/auth/context/api-authorization";
import {
  isPendingReviewArea,
  PendingReviewNotificationService,
  type PendingReviewFilters,
} from "@/modules/afiliaciones/expedientes/Services/PendingReviewNotificationService";

export const runtime = "nodejs";

const APPLICATION_STATUSES = new Set([
  "DRAFT",
  "PENDING",
  "UNDER_EVALUACION",
  "OBSERVED",
  "RESOLVED",
  "READY_FOR_PAYMENT",
  "COMPLETED",
  "REJECTED",
]);
const VALIDATION_STATUSES = new Set(["PENDING", "UNDER_EVALUATION"]);

export async function GET(request: NextRequest) {
  try {
    await requireApiPermission("read", "applications");
    const params = request.nextUrl.searchParams;
    const areaParam = params.get("area");
    if (areaParam && areaParam !== "TODAS" && !isPendingReviewArea(areaParam)) {
      return NextResponse.json({ success: false, error: "Área inválida." }, { status: 400 });
    }
    const status = params.get("status") ?? undefined;
    if (status && !APPLICATION_STATUSES.has(status)) {
      return NextResponse.json({ success: false, error: "Estado general inválido." }, { status: 400 });
    }
    const validationStatus = params.get("validationStatus") ?? undefined;
    if (validationStatus && !VALIDATION_STATUSES.has(validationStatus)) {
      return NextResponse.json({ success: false, error: "Estado de área inválido." }, { status: 400 });
    }
    const modality = params.get("modality") ?? undefined;
    if (modality && modality !== "ACTIVE" && modality !== "STUDENT") {
      return NextResponse.json({ success: false, error: "Modalidad inválida." }, { status: 400 });
    }
    const pageParam = params.get("page");
    const page = pageParam && /^\d+$/.test(pageParam) ? Number(pageParam) : 1;
    const orderByParam = params.get("orderBy");
    const filters: PendingReviewFilters = {
      search: params.get("search") ?? undefined,
      area: areaParam && isPendingReviewArea(areaParam) ? areaParam : undefined,
      status,
      modality,
      validationStatus: validationStatus as PendingReviewFilters["validationStatus"],
      dateFrom: params.get("dateFrom") ?? undefined,
      dateTo: params.get("dateTo") ?? undefined,
      orderBy: orderByParam === "oldest" ? "oldest" : "recent",
      page,
    };
    const result = await new PendingReviewNotificationService().listPending(filters);
    return NextResponse.json({ success: true, ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch (error: unknown) {
    console.error("[PendingReviews List Error]:", error);
    const status = apiAuthorizationStatus(error, 500);
    return NextResponse.json(
      { success: false, error: status < 500 ? "No autorizado." : "No se pudieron listar las revisiones pendientes." },
      { status },
    );
  }
}
