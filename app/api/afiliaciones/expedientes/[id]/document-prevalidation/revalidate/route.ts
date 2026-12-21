import { NextResponse } from "next/server";
import { ConfigurationError, getDocumentAiConfig } from "@/lib/config/env";
import { ApiAuthorizationError, requireApiPermission } from "@/modules/auth/context/api-authorization";
import { canManageApplicantNotifications } from "@/modules/afiliaciones/expedientes/Utils/applicantNotificationPermissions";
import { AcademicDocumentFileError } from "@/modules/afiliaciones/document-validation/Services/DocumentPrevalidationService";
import {
  DocumentPrevalidationService,
  DocumentPrevalidationServiceError,
} from "@/modules/afiliaciones/document-validation/Services/DocumentPrevalidationService";
import { documentPrevalidationRateLimiter } from "@/modules/afiliaciones/document-validation/Services/InMemoryRateLimiter";

export const runtime = "nodejs";

const RATE_LIMIT_MAX = 10;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;

function parseId(value: string): number | null {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function jsonError(message: string, status: number, code?: string, retryAfterMs?: number) {
  const response = NextResponse.json({ success: false, ...(code ? { code } : {}), message }, { status });
  if (retryAfterMs) response.headers.set("Retry-After", String(Math.ceil(retryAfterMs / 1000)));
  return response;
}

/**
 * Revalidación administrativa de un documento académico ya almacenado.
 * Reutiliza el archivo original de S3, conserva el historial y registra la
 * auditoría del usuario que ejecuta la acción.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const applicationId = parseId((await params).id);
    if (!applicationId) return jsonError("Expediente inválido.", 400);

    const user = await requireApiPermission("update", "applications");
    if (!canManageApplicantNotifications(user.role.slug)) {
      return jsonError("No autorizado.", 403);
    }

    const body = await request.json().catch(() => null) as { prevalidationId?: unknown } | null;
    const prevalidationId = typeof body?.prevalidationId === "string" ? body.prevalidationId.trim() : "";
    if (!prevalidationId || prevalidationId.length > 64) {
      return jsonError("Análisis documental inválido.", 400, "INVALID_PREVALIDATION_ID");
    }

    const rateLimit = documentPrevalidationRateLimiter.consume(
      `admin-revalidation:application:${applicationId}`,
      RATE_LIMIT_MAX,
      RATE_LIMIT_WINDOW_MS,
    );
    if (!rateLimit.allowed) {
      return jsonError(
        "Se realizaron demasiadas revalidaciones en poco tiempo. Espera unos minutos.",
        429,
        "RATE_LIMITED",
        rateLimit.retryAfterMs,
      );
    }

    let config;
    try {
      config = getDocumentAiConfig();
    } catch (error) {
      if (error instanceof ConfigurationError) {
        return jsonError("La prevalidación no tiene una configuración válida.", 503, "DOCUMENT_AI_CONFIGURATION");
      }
      throw error;
    }
    if (!config.enabled) {
      return jsonError("La prevalidación documental no está habilitada.", 409, "DOCUMENT_AI_DISABLED");
    }

    const service = new DocumentPrevalidationService(config);
    const result = await service.revalidateStored({
      applicationId,
      prevalidationId,
      actorUserId: user.id,
      trigger: "ADMIN_UI",
    });

    return NextResponse.json(
      { success: true, data: result },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof ApiAuthorizationError) return jsonError(error.message, error.status);
    if (error instanceof DocumentPrevalidationServiceError) return jsonError(error.message, error.status, error.code);
    if (error instanceof AcademicDocumentFileError) return jsonError(error.message, 422, error.code);
    if (error instanceof ConfigurationError) {
      return jsonError("La prevalidación no tiene una configuración válida.", 503, "DOCUMENT_AI_CONFIGURATION");
    }
    console.error("[DocumentPrevalidation] Error al revalidar documento.");
    return jsonError("No se pudo completar la revalidación documental.", 500, "REVALIDATION_FAILED");
  }
}
