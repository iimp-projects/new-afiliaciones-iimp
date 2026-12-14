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
const AREA_VALIDATION_STATUSES = new Set(["PENDING", "UNDER_EVALUATION", "OBSERVED", "RESOLVED", "APPROVED", "REJECTED"]);
const ENDORSEMENT_STATUSES = new Set(["PENDING", "APPROVED", "REJECTED"]);
const PAYMENT_STATUSES = new Set(["PENDING", "PAID", "FAILED"]);
const GENDERS = new Set(["MALE", "FEMALE", "OTHER", "PREFER_NOT_TO_SAY"]);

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
    const logisticValidation = params.get("logisticValidation") ?? undefined;
    const associateValidation = params.get("associateValidation") ?? undefined;
    const comiteValidation = params.get("comiteValidation") ?? undefined;
    const legalValidation = params.get("legalValidation") ?? undefined;
    const comunicacionesValidation = params.get("comunicacionesValidation") ?? undefined;
    for (const value of [logisticValidation, associateValidation, comiteValidation, legalValidation, comunicacionesValidation]) {
      if (value && value !== "Todos" && !AREA_VALIDATION_STATUSES.has(value)) {
        return NextResponse.json({ success: false, error: "Estado de área inválido." }, { status: 400 });
      }
    }
    const endorsementStatus = params.get("endorsementStatus") ?? undefined;
    if (endorsementStatus && endorsementStatus !== "Todos" && !ENDORSEMENT_STATUSES.has(endorsementStatus)) {
      return NextResponse.json({ success: false, error: "Estado de avales inválido." }, { status: 400 });
    }
    const paymentStatus = params.get("paymentStatus") ?? undefined;
    if (paymentStatus && paymentStatus !== "Todos" && !PAYMENT_STATUSES.has(paymentStatus)) {
      return NextResponse.json({ success: false, error: "Estado de pago inválido." }, { status: 400 });
    }
    const gender = params.get("gender") ?? undefined;
    if (gender && gender !== "Todos" && !GENDERS.has(gender)) {
      return NextResponse.json({ success: false, error: "Género inválido." }, { status: 400 });
    }
    const parseOptionalId = (name: string) => {
      const value = params.get(name);
      if (!value || value === "Todos") return undefined;
      if (!/^\d+$/.test(value) || Number(value) < 1) return null;
      return Number(value);
    };
    const countryId = parseOptionalId("countryId");
    const universityId = parseOptionalId("universityId");
    const evaluatorId = parseOptionalId("evaluatorId");
    if (countryId === null || universityId === null || evaluatorId === null) {
      return NextResponse.json({ success: false, error: "Filtro numérico inválido." }, { status: 400 });
    }
    const company = params.get("company") ?? undefined;
    const pageParam = params.get("page");
    const page = pageParam && /^\d+$/.test(pageParam) ? Number(pageParam) : 1;
    const orderByParam = params.get("orderBy");
    const filters: PendingReviewFilters = {
      search: params.get("search") ?? undefined,
      area: areaParam && isPendingReviewArea(areaParam) ? areaParam : undefined,
      status,
      modality,
      logisticValidation,
      associateValidation,
      comiteValidation,
      legalValidation,
      comunicacionesValidation,
      endorsementStatus,
      paymentStatus,
      gender,
      countryId,
      universityId,
      company,
      evaluatorId,
      validationStatus: validationStatus as PendingReviewFilters["validationStatus"],
      dateFrom: params.get("dateFrom") ?? undefined,
      dateTo: params.get("dateTo") ?? undefined,
      orderBy: orderByParam === "oldest" ? "oldest" : orderByParam === "priority" ? "priority" : "recent",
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
