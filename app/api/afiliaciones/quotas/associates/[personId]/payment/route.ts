import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { PaymentMethod } from "@prisma/client";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { ApiAuthorizationError, requireApiPermission } from "@/modules/auth/context/api-authorization";
import { isAdvanceQuotasPaymentsEnabled } from "@/modules/afiliaciones/quotas/Config/QuotaAdvanceConfig";
import { AssociateQuotaPaymentService, QuotaAdvancePaymentError } from "@/modules/afiliaciones/quotas/Services/AssociateQuotaPaymentService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store, no-cache, must-revalidate", Pragma: "no-cache", Expires: "0" };

export async function GET(request: Request, { params }: { params: Promise<{ personId: string }> }) {
  const correlationId = resolveCorrelationId(request);
  const fail = (status: number, code: string, message: string) => NextResponse.json({ success: false, code, message, correlationId }, { status, headers: { ...NO_STORE, "X-Correlation-Id": correlationId } });
  if (!isAdvanceQuotasPaymentsEnabled()) return fail(503, "FEATURE_DISABLED", "El pago de cuotas anticipadas está deshabilitado.");
  try {
    await requireApiPermission("read", "quotas");
  } catch (error) {
    if (error instanceof ApiAuthorizationError) return fail(error.status, error.status === 401 ? "UNAUTHENTICATED" : "FORBIDDEN", error.message);
    return fail(500, "INTERNAL_ERROR", "No fue posible validar permisos.");
  }
  const personId = positiveInt((await params).personId);
  if (!personId) return fail(400, "INVALID_INPUT", "Identificador de asociado inválido.");
  try {
    const data = await new AssociateQuotaPaymentService().preview(personId);
    return NextResponse.json({ success: true, data }, { headers: { ...NO_STORE, "X-Correlation-Id": correlationId } });
  } catch (error) {
    if (error instanceof QuotaAdvancePaymentError) return fail(error.status, error.code, error.message);
    console.error("[Quota Payment Preview]", error instanceof Error ? error.name : "unknown");
    return fail(500, "INTERNAL_ERROR", "No fue posible cargar las cuotas del asociado.");
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ personId: string }> }) {
  const correlationId = resolveCorrelationId(request);
  const fail = (status: number, code: string, message: string, details?: unknown) => NextResponse.json({ success: false, code, message, ...(details !== undefined ? { details } : {}), correlationId }, { status, headers: { ...NO_STORE, "X-Correlation-Id": correlationId } });
  if (!isAdvanceQuotasPaymentsEnabled()) return fail(503, "FEATURE_DISABLED", "El pago de cuotas anticipadas está deshabilitado.");
  let user: Awaited<ReturnType<typeof requireApiPermission>>;
  try {
    user = await requireApiPermission("create", "quotas");
  } catch (error) {
    if (error instanceof ApiAuthorizationError) return fail(error.status, error.status === 401 ? "UNAUTHENTICATED" : "FORBIDDEN", error.message);
    return fail(500, "INTERNAL_ERROR", "No fue posible validar permisos.");
  }
  const personId = positiveInt((await params).personId);
  if (!personId) return fail(400, "INVALID_INPUT", "Identificador de asociado inválido.");
  const rate = consumeRateLimit(`advance-quota-manual:${user.id}`, 10, 60_000);
  if (!rate.allowed) return fail(429, "RATE_LIMITED", "Demasiadas solicitudes. Intenta nuevamente en un minuto.");
  let body: Record<string, unknown>;
  try {
    body = await request.json() as Record<string, unknown>;
  } catch {
    return fail(400, "INVALID_INPUT", "El cuerpo JSON no es válido.");
  }
  try {
    const service = new AssociateQuotaPaymentService();
    if (body.action === "recover") {
      const key = typeof body.idempotencyKey === "string" ? body.idempotencyKey : "";
      const data = await service.recover(key, correlationId);
      return NextResponse.json({ success: true, data }, { status: data.outcome === "PENDING_RECOVERY" ? 202 : 200, headers: { ...NO_STORE, "X-Correlation-Id": correlationId } });
    }
    const method = parseMethod(body.method);
    if (!method) return fail(400, "INVALID_INPUT", "El medio de pago manual no es válido.");
    const paidAt = typeof body.paidAt === "string" ? new Date(body.paidAt) : new Date();
    const quotaIds = Array.isArray(body.quotaIds) ? body.quotaIds.map(Number) : [];
    const idempotencyKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey : "";
    const data = await service.registerManual({
      personId,
      actorUserId: user.id,
      idempotencyKey,
      quotaIds,
      method,
      paidAt,
      reference: typeof body.reference === "string" ? body.reference : null,
      comment: typeof body.comment === "string" ? body.comment : null,
      billing: body.billing,
      correlationId,
    });
    return NextResponse.json({ success: true, data }, { status: data.outcome === "PENDING_RECOVERY" ? 202 : 201, headers: { ...NO_STORE, "X-Correlation-Id": correlationId } });
  } catch (error) {
    if (error instanceof QuotaAdvancePaymentError) return fail(error.status, error.code, error.message, error.details);
    console.error("[Quota Manual Payment]", error instanceof Error ? error.name : "unknown");
    return fail(500, "INTERNAL_ERROR", "No fue posible registrar el pago manual consolidado.");
  }
}

function positiveInt(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function parseMethod(value: unknown): PaymentMethod | null {
  if (value === PaymentMethod.BANK_TRANSFER || value === PaymentMethod.CASH || value === PaymentMethod.UNKNOWN) return value;
  if (value === "TRANSFER") return PaymentMethod.BANK_TRANSFER;
  if (value === "CASH") return PaymentMethod.CASH;
  return null;
}

function resolveCorrelationId(request: Request): string {
  const incoming = request.headers.get("x-correlation-id")?.trim();
  if (incoming && /^[A-Za-z0-9_-]{8,64}$/.test(incoming)) return incoming;
  return randomUUID();
}
