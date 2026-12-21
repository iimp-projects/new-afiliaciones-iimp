import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { ApiAuthorizationError, requireApiPermission } from "@/modules/auth/context/api-authorization";
import { isAdvanceQuotasEnabled } from "@/modules/afiliaciones/quotas/Config/QuotaAdvanceConfig";
import { QuotaCreationError, QuotaCreationService } from "@/modules/afiliaciones/quotas/Services/QuotaCreationService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store, no-cache, must-revalidate", Pragma: "no-cache", Expires: "0" };

export async function GET(request: Request, { params }: { params: Promise<{ personId: string }> }) {
  return handle(request, params, "preview");
}

export async function POST(request: Request, { params }: { params: Promise<{ personId: string }> }) {
  return handle(request, params, "create");
}

async function handle(request: Request, params: Promise<{ personId: string }>, action: "preview" | "create") {
  const correlationId = resolveCorrelationId(request);
  const noStore = (body: Record<string, unknown>, status: number, extra: Record<string, string> = {}) =>
    NextResponse.json(body, { status, headers: { ...NO_STORE_HEADERS, "X-Correlation-Id": correlationId, ...extra } });
  if (!isAdvanceQuotasEnabled()) {
    return noStore({ success: false, code: "FEATURE_DISABLED", message: "La gestión anticipada de cuotas está deshabilitada.", correlationId }, 503);
  }
  let user: Awaited<ReturnType<typeof requireApiPermission>>;
  try {
    user = await requireApiPermission("create", "quotas");
  } catch (error) {
    if (error instanceof ApiAuthorizationError) {
      return noStore({ success: false, code: error.status === 401 ? "UNAUTHENTICATED" : "FORBIDDEN_INTERNAL", message: error.status === 401 ? "Sesión expirada." : "Sin permiso para gestionar cuotas.", correlationId }, error.status);
    }
    return noStore({ success: false, code: "INTERNAL_ERROR", message: "No fue posible procesar la solicitud.", correlationId }, 500);
  }
  const personId = Number((await params).personId);
  if (!Number.isInteger(personId) || personId < 1) {
    return noStore({ success: false, code: "INVALID_INPUT", message: "Identificador de asociado inválido.", correlationId }, 400);
  }
  const rate = consumeRateLimit(`quota-annualities-${action}:${user.id}`, action === "create" ? 5 : 30, 60_000);
  if (!rate.allowed) {
    return noStore({ success: false, code: "RATE_LIMITED", message: "Demasiadas solicitudes. Intenta nuevamente en un minuto.", correlationId }, 429, { "Retry-After": String(rate.retryAfterSeconds) });
  }
  let body: unknown = {};
  if (action === "create") {
    try {
      body = await request.json();
    } catch {
      return noStore({ success: false, code: "INVALID_INPUT", message: "El cuerpo JSON no es válido.", correlationId }, 400);
    }
  } else {
    const url = new URL(request.url);
    const rawYears = url.searchParams.get("years");
    const fromYear = url.searchParams.get("fromYear");
    const toYear = url.searchParams.get("toYear");
    body = {
      idempotencyKey: "preview-annualities-0000",
      ...(rawYears ? { years: rawYears.split(",").map(Number).filter(Number.isInteger) } : {}),
      ...(fromYear ? { fromYear: Number(fromYear) } : {}),
      ...(toYear ? { toYear: Number(toYear) } : {}),
    };
  }
  try {
    const service = new QuotaCreationService();
    const data = action === "preview"
      ? await service.previewAnnualities(personId, body)
      : await service.createAnnualities(personId, { id: user.id }, body, correlationId);
    return noStore({ success: true, data }, action === "create" ? 201 : 200);
  } catch (error) {
    if (error instanceof QuotaCreationError) {
      return noStore({ success: false, code: error.code, message: error.message, correlationId }, error.status);
    }
    console.error("[Quota Annualities API]", error instanceof Error ? error.name : "unknown");
    return noStore({ success: false, code: "INTERNAL_ERROR", message: "No fue posible procesar las anualidades.", correlationId }, 500);
  }
}

function resolveCorrelationId(request: Request): string {
  const incoming = request.headers.get("x-correlation-id")?.trim();
  if (incoming && /^[A-Za-z0-9_-]{8,64}$/.test(incoming)) return incoming;
  return randomUUID();
}
