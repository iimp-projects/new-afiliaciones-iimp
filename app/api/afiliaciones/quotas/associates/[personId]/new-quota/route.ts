import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { ApiAuthorizationError, requireApiPermission } from "@/modules/auth/context/api-authorization";
import { QuotaCreationError, QuotaCreationService } from "@/modules/afiliaciones/quotas/Services/QuotaCreationService";
import { AssociatesApiConfigurationError } from "@/modules/afiliaciones/associates-integration/Config/AssociatesApiConfig";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
  Pragma: "no-cache",
  Expires: "0",
};

export async function GET(request: Request, { params }: { params: Promise<{ personId: string }> }) {
  return handle(request, params, "preview");
}

export async function POST(request: Request, { params }: { params: Promise<{ personId: string }> }) {
  return handle(request, params, "create");
}

async function handle(request: Request, params: Promise<{ personId: string }>, action: "preview" | "create") {
  const correlationId = resolveCorrelationId(request);
  let user: Awaited<ReturnType<typeof requireApiPermission>>;
  try {
    user = await requireApiPermission("create", "quotas");
  } catch (error) {
    if (error instanceof ApiAuthorizationError) {
      return errorResponse(error.status === 401 ? "UNAUTHENTICATED" : "FORBIDDEN_INTERNAL", error.status === 401 ? "Sesión expirada." : "Sin permiso para crear cuotas.", error.status, correlationId);
    }
    return errorResponse("INTERNAL_ERROR", "No fue posible procesar la solicitud.", 500, correlationId);
  }

  const personId = Number((await params).personId);
  if (!Number.isInteger(personId) || personId < 1) {
    return errorResponse("INVALID_INPUT", "Identificador de asociado inválido.", 400, correlationId);
  }

  const rate = consumeRateLimit(
    `quota-${action}:${user.id}`,
    action === "create" ? 10 : 30,
    60_000,
  );
  if (!rate.allowed) {
    return errorResponse("RATE_LIMITED", "Demasiadas solicitudes. Intenta nuevamente en un minuto.", 429, correlationId, {
      "Retry-After": String(rate.retryAfterSeconds),
    });
  }

  let body: unknown = {};
  if (action === "create") {
    try {
      body = await request.json();
    } catch {
      return errorResponse("INVALID_INPUT", "El cuerpo JSON no es válido.", 400, correlationId);
    }
  }

  try {
    const service = new QuotaCreationService();
    const data = action === "preview"
      ? await service.preview(personId)
      : await service.create(personId, { id: user.id }, body, correlationId);
    return NextResponse.json({ success: true, data }, { status: action === "create" ? 201 : 200, headers: { ...NO_STORE_HEADERS, "X-Correlation-Id": correlationId } });
  } catch (error) {
    if (error instanceof AssociatesApiConfigurationError) {
      return errorResponse("SIE_UNAVAILABLE", "La integración de cuotas con SIE no está configurada.", 503, correlationId);
    }
    if (error instanceof QuotaCreationError) {
      return errorResponse(error.code, error.message, error.status, correlationId);
    }
    console.error("[Quota Creation API]", error instanceof Error ? error.name : "unknown");
    return errorResponse("INTERNAL_ERROR", "No fue posible crear la cuota.", 500, correlationId);
  }
}

function resolveCorrelationId(request: Request): string {
  const incoming = request.headers.get("x-correlation-id")?.trim();
  if (incoming && /^[A-Za-z0-9_-]{8,64}$/.test(incoming)) return incoming;
  return randomUUID();
}

function errorResponse(
  code: string,
  message: string,
  status: number,
  correlationId: string,
  extraHeaders: Record<string, string> = {},
) {
  return NextResponse.json(
    { success: false, outcome: "ERROR", code, message, correlationId },
    { status, headers: { ...NO_STORE_HEADERS, "X-Correlation-Id": correlationId, ...extraHeaders } },
  );
}
