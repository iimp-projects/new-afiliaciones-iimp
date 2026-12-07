import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { ApiAuthorizationError, requireApiPermission } from "@/modules/auth/context/api-authorization";
import { AssociatesApiConfigurationError } from "@/modules/afiliaciones/associates-integration/Config/AssociatesApiConfig";
import { VoucherRequestError } from "@/modules/afiliaciones/vouchers/Models/VoucherRequest";
import { ManualVoucherRequestService } from "@/modules/afiliaciones/vouchers/Services/ManualVoucherRequestService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store, no-cache, must-revalidate", Pragma: "no-cache", Expires: "0" };

export async function GET(request: Request, { params }: { params: Promise<{ personId: string }> }) {
  const correlationId = resolveCorrelationId(request);
  try {
    await requireApiPermission("read", "quotas");
  } catch (error) {
    if (error instanceof ApiAuthorizationError) return errorResponse("FORBIDDEN", "Sin permiso para consultar vouchers.", error.status, correlationId);
    return errorResponse("INTERNAL_ERROR", "No fue posible procesar la solicitud.", 500, correlationId);
  }
  const personId = Number((await params).personId);
  try {
    const service = new ManualVoucherRequestService();
    const [preview, requests] = await Promise.all([service.preview(personId), service.list(personId)]);
    return NextResponse.json({ success: true, data: { ...preview, requests } }, { headers: { ...NO_STORE_HEADERS, "X-Correlation-Id": correlationId } });
  } catch (error) {
    return handleError(error, correlationId, "No fue posible consultar el estado del voucher.");
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ personId: string }> }) {
  const correlationId = resolveCorrelationId(request);
  let user: Awaited<ReturnType<typeof requireApiPermission>>;
  try {
    user = await requireApiPermission("create", "quotas");
  } catch (error) {
    if (error instanceof ApiAuthorizationError) return errorResponse("FORBIDDEN", "Sin permiso para solicitar vouchers.", error.status, correlationId);
    return errorResponse("INTERNAL_ERROR", "No fue posible procesar la solicitud.", 500, correlationId);
  }

  const personId = Number((await params).personId);
  if (!Number.isInteger(personId) || personId < 1) return errorResponse("INVALID_INPUT", "Identificador de asociado inválido.", 400, correlationId);

  const rate = consumeRateLimit(`voucher-create:${user.id}`, 10, 60_000);
  if (!rate.allowed) return errorResponse("TOO_MANY_REQUESTS", "Demasiadas solicitudes. Intenta nuevamente en un minuto.", 429, correlationId, { "Retry-After": String(rate.retryAfterSeconds) });

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return errorResponse("INVALID_INPUT", "El cuerpo JSON no es válido.", 400, correlationId);
  }

  const tipoPago = Number(body.tipoPago);
  const selection = Array.isArray(body.selection) ? (body.selection as Array<{ concepto: string; anno: number }>) : [];
  if (![1, 2, 3, 4].includes(tipoPago)) return errorResponse("INVALID_INPUT", "El medio de pago debe ser 1, 2, 3 o 4.", 400, correlationId);

  try {
    const service = new ManualVoucherRequestService();
    const result = await service.create(
      {
        personId,
        actorUserId: user.id,
        tipoPago: tipoPago as 1 | 2 | 3 | 4,
        selection: selection.map((item) => ({ concepto: item.concepto as "INSCRIPCION" | "CUOTA", anno: Number(item.anno) })),
        billing: typeof body.billing === "object" && body.billing !== null ? (body.billing as never) : undefined,
      },
      correlationId,
    );
    const status = result.outcome === "GENERATED" ? 201 : 202;
    return NextResponse.json({ success: true, data: result }, { status, headers: { ...NO_STORE_HEADERS, "X-Correlation-Id": correlationId } });
  } catch (error) {
    return handleError(error, correlationId, "No fue posible generar el voucher.");
  }
}

function handleError(error: unknown, correlationId: string, fallback: string) {
  if (error instanceof AssociatesApiConfigurationError) return errorResponse("SIE_UNAVAILABLE", "La integración con SIE no está configurada.", 503, correlationId);
  if (error instanceof VoucherRequestError) return errorResponse(error.code, error.message, error.status, correlationId);
  console.error("[Manual Voucher API]", error instanceof Error ? error.name : "unknown");
  return errorResponse("INTERNAL_ERROR", fallback, 500, correlationId);
}

function resolveCorrelationId(request: Request): string {
  const incoming = request.headers.get("x-correlation-id")?.trim();
  if (incoming && /^[A-Za-z0-9_-]{8,64}$/.test(incoming)) return incoming;
  return randomUUID();
}

function errorResponse(code: string, message: string, status: number, correlationId: string, extraHeaders: Record<string, string> = {}) {
  return NextResponse.json(
    { success: false, outcome: "ERROR", code, message, correlationId },
    { status, headers: { ...NO_STORE_HEADERS, "X-Correlation-Id": correlationId, ...extraHeaders } },
  );
}
