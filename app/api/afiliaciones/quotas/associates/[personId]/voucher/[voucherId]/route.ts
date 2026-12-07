import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { ApiAuthorizationError, requireApiPermission } from "@/modules/auth/context/api-authorization";
import { AssociatesApiConfigurationError } from "@/modules/afiliaciones/associates-integration/Config/AssociatesApiConfig";
import { VoucherRequestError } from "@/modules/afiliaciones/vouchers/Models/VoucherRequest";
import { ManualVoucherRequestService } from "@/modules/afiliaciones/vouchers/Services/ManualVoucherRequestService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store, no-cache, must-revalidate", Pragma: "no-cache", Expires: "0" };

export async function POST(request: Request, { params }: { params: Promise<{ personId: string; voucherId: string }> }) {
  const correlationId = resolveCorrelationId(request);
  let user: Awaited<ReturnType<typeof requireApiPermission>>;
  try {
    user = await requireApiPermission("create", "quotas");
  } catch (error) {
    if (error instanceof ApiAuthorizationError) return errorResponse("FORBIDDEN", "Sin permiso para gestionar vouchers.", error.status, correlationId);
    return errorResponse("INTERNAL_ERROR", "No fue posible procesar la solicitud.", 500, correlationId);
  }

  const resolved = await params;
  const personId = Number(resolved.personId);
  const voucherId = Number(resolved.voucherId);
  if (!Number.isInteger(personId) || personId < 1 || !Number.isInteger(voucherId) || voucherId < 1) {
    return errorResponse("INVALID_INPUT", "Identificador inválido.", 400, correlationId);
  }

  let action: "reconcile" | "retry" = "reconcile";
  try {
    const body = (await request.json().catch(() => ({}))) as { action?: string };
    if (body.action === "retry") action = "retry";
  } catch { /* cuerpo opcional */ }

  try {
    const service = new ManualVoucherRequestService();
    const request_ = await service.list(personId).then((items) => items.find((item) => item.id === voucherId) ?? null);
    if (!request_) return errorResponse("NOT_FOUND", "Solicitud de voucher no encontrada para el asociado.", 404, correlationId);
    const result = action === "retry" ? await service.retry(voucherId, user.id) : await service.reconcile(voucherId, user.id);
    return NextResponse.json({ success: true, data: result }, { headers: { ...NO_STORE_HEADERS, "X-Correlation-Id": correlationId } });
  } catch (error) {
    if (error instanceof AssociatesApiConfigurationError) return errorResponse("SIE_UNAVAILABLE", "La integración con SIE no está configurada.", 503, correlationId);
    if (error instanceof VoucherRequestError) return errorResponse(error.code, error.message, error.status, correlationId);
    console.error("[Manual Voucher Action]", error instanceof Error ? error.name : "unknown");
    return errorResponse("INTERNAL_ERROR", "No fue posible procesar la acción del voucher.", 500, correlationId);
  }
}

function resolveCorrelationId(request: Request): string {
  const incoming = request.headers.get("x-correlation-id")?.trim();
  if (incoming && /^[A-Za-z0-9_-]{8,64}$/.test(incoming)) return incoming;
  return randomUUID();
}

function errorResponse(code: string, message: string, status: number, correlationId: string) {
  return NextResponse.json({ success: false, outcome: "ERROR", code, message, correlationId }, { status, headers: { ...NO_STORE_HEADERS, "X-Correlation-Id": correlationId } });
}
