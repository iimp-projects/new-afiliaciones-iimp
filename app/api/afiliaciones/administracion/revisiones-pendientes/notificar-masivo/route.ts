import { NextRequest, NextResponse } from "next/server";
import { apiAuthorizationStatus, requireApiPermission } from "@/modules/auth/context/api-authorization";
import {
  isPendingReviewArea,
  PendingReviewNotificationService,
  type PendingReviewFilters,
} from "@/modules/afiliaciones/expedientes/Services/PendingReviewNotificationService";

export const runtime = "nodejs";

function parseRecipients(value: unknown): string[] | undefined | null {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) return null;
  return value as string[];
}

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

function parseFilters(raw: unknown): PendingReviewFilters | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const input = raw as Record<string, unknown>;
  const area = input.area;
  if (area && area !== "TODAS" && !isPendingReviewArea(area)) return null;
  const status = typeof input.status === "string" && input.status ? input.status : undefined;
  if (status && !APPLICATION_STATUSES.has(status)) return null;
  const validationStatus = typeof input.validationStatus === "string" && input.validationStatus ? input.validationStatus : undefined;
  if (validationStatus && !VALIDATION_STATUSES.has(validationStatus)) return null;
  const modality = typeof input.modality === "string" && input.modality ? input.modality : undefined;
  if (modality && modality !== "ACTIVE" && modality !== "STUDENT") return null;
  return {
    search: typeof input.search === "string" ? input.search : undefined,
    area: isPendingReviewArea(area) ? area : undefined,
    status,
    modality,
    validationStatus: validationStatus as PendingReviewFilters["validationStatus"],
    dateFrom: typeof input.dateFrom === "string" ? input.dateFrom : undefined,
    dateTo: typeof input.dateTo === "string" ? input.dateTo : undefined,
    orderBy: input.orderBy === "oldest" ? "oldest" : "recent",
  };
}

export async function POST(request: NextRequest) {
  try {
    const currentUser = await requireApiPermission("update", "applications");
    const body = (await request.json().catch(() => null)) as { mode?: unknown; items?: unknown; filters?: unknown; recipients?: unknown } | null;
    const actorName = `${currentUser.person.firstName} ${currentUser.person.paternalLastName}`.trim();
    const service = new PendingReviewNotificationService();
    const recipients = parseRecipients(body?.recipients);
    if (recipients === null) {
      return NextResponse.json({ success: false, error: "Los destinatarios deben ser una lista de correos válidos." }, { status: 400 });
    }

    if (body?.mode === "selected") {
      if (!Array.isArray(body.items) || body.items.length === 0) {
        return NextResponse.json({ success: false, error: "Selecciona al menos un expediente para enviar." }, { status: 400 });
      }
      if (body.items.length > 500) {
        return NextResponse.json({ success: false, error: "Demasiados expedientes seleccionados en un solo envío (máximo 500)." }, { status: 400 });
      }
      const targets: Array<{ applicationId: number; area: "LOGISTICA" | "ASOCIADOS" | "COMITE" }> = [];
      for (const item of body.items) {
        if (!item || typeof item !== "object" || Array.isArray(item)) {
          return NextResponse.json({ success: false, error: "Selección inválida." }, { status: 400 });
        }
        const record = item as { applicationId?: unknown; area?: unknown };
        const applicationId = Number(record.applicationId);
        if (!Number.isSafeInteger(applicationId) || applicationId < 1 || !isPendingReviewArea(record.area)) {
          return NextResponse.json({ success: false, error: "Selección inválida." }, { status: 400 });
        }
        targets.push({ applicationId, area: record.area });
      }
      const result = await service.notifyBulk(targets, actorName, "BULK_SELECTED", recipients);
      return NextResponse.json({ success: true, data: result });
    }

    if (body?.mode === "filtered") {
      const filters = parseFilters(body.filters);
      if (!filters) {
        return NextResponse.json({ success: false, error: "Filtros inválidos." }, { status: 400 });
      }
      const result = await service.notifyFiltered(filters, actorName, recipients);
      return NextResponse.json({ success: true, data: result });
    }

    return NextResponse.json({ success: false, error: "Modo de envío inválido." }, { status: 400 });
  } catch (error: unknown) {
    console.error("[PendingReviews Bulk Notify Error]:", error);
    const status = apiAuthorizationStatus(error, 500);
    return NextResponse.json(
      { success: false, error: status < 500 ? "No autorizado." : "No se pudo realizar el envío masivo." },
      { status },
    );
  }
}
