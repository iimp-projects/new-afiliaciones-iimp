import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { ApiAuthorizationError, requireApiPermission } from "@/modules/auth/context/api-authorization";
import { isAdvanceQuotasGatewayEnabled, isAdvanceQuotasSimulationEnabled } from "@/modules/afiliaciones/quotas/Config/QuotaAdvanceConfig";
import { paymentConfig } from "@/modules/afiliaciones/payments/Config/PaymentConfig";
import { MockPaymentProvider, type MockPaymentScenario } from "@/modules/afiliaciones/payments/Providers/MockPaymentProvider";
import { NiubizPaymentProvider } from "@/modules/afiliaciones/payments/Providers/NiubizPaymentProvider";
import { AssociateQuotaGatewayService, QuotaGatewayError } from "@/modules/afiliaciones/quotas/Services/AssociateQuotaGatewayService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store, no-cache, must-revalidate", Pragma: "no-cache", Expires: "0" };

export async function POST(request: Request, { params }: { params: Promise<{ personId: string }> }) {
  const correlationId = resolveCorrelationId(request);
  const fail = (status: number, code: string, message: string, details?: unknown) => NextResponse.json({ success: false, code, message, ...(details !== undefined ? { details } : {}), correlationId }, { status, headers: { ...NO_STORE, "X-Correlation-Id": correlationId } });
  if (!isAdvanceQuotasGatewayEnabled()) return fail(503, "FEATURE_DISABLED", "El pago de cuotas por pasarela está deshabilitado.");
  let user: Awaited<ReturnType<typeof requireApiPermission>>;
  try {
    user = await requireApiPermission("create", "quotas");
  } catch (error) {
    if (error instanceof ApiAuthorizationError) return fail(error.status, error.status === 401 ? "UNAUTHENTICATED" : "FORBIDDEN", error.message);
    return fail(500, "INTERNAL_ERROR", "No fue posible validar permisos.");
  }
  const personId = positiveInt((await params).personId);
  if (!personId) return fail(400, "INVALID_INPUT", "Identificador de asociado inválido.");
  const rate = consumeRateLimit(`advance-quota-gateway:${user.id}`, 10, 60_000);
  if (!rate.allowed) return fail(429, "RATE_LIMITED", "Demasiadas solicitudes. Intenta nuevamente en un minuto.");
  let body: Record<string, unknown>;
  try {
    body = await request.json() as Record<string, unknown>;
  } catch {
    return fail(400, "INVALID_INPUT", "El cuerpo JSON no es válido.");
  }
  try {
    const provider = buildLocalProvider();
    const service = new AssociateQuotaGatewayService({ provider });
    if (body.action === "confirm") {
      const paymentId = positiveInt(body.paymentId);
      const token = typeof body.transactionToken === "string" ? body.transactionToken : "";
      if (!paymentId) return fail(400, "INVALID_INPUT", "paymentId inválido.");
      const data = await service.authorize(paymentId, token, typeof body.paymentChannel === "string" ? body.paymentChannel : undefined, correlationId);
      return NextResponse.json({ success: true, data }, { status: data.outcome === "PENDING_RECOVERY" ? 202 : 200, headers: { ...NO_STORE, "X-Correlation-Id": correlationId } });
    }
    if (body.action === "recover") {
      const paymentId = positiveInt(body.paymentId);
      if (!paymentId) return fail(400, "INVALID_INPUT", "paymentId inválido.");
      const data = await service.recoverApprovedById(paymentId, correlationId).catch((error) => {
        if (error instanceof QuotaGatewayError && error.code === "PAYMENT_NOT_FOUND") return null;
        throw error;
      });
      if (!data) return fail(404, "PAYMENT_NOT_FOUND", "Pago de cuotas no encontrado.");
      return NextResponse.json({ success: true, data }, { status: data.outcome === "PENDING_RECOVERY" ? 202 : 200, headers: { ...NO_STORE, "X-Correlation-Id": correlationId } });
    }
    const quotaIds = Array.isArray(body.quotaIds) ? body.quotaIds.map(Number) : [];
    const idempotencyKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey : "";
    const data = await service.initiate({
      personId,
      actorUserId: user.id,
      idempotencyKey,
      quotaIds,
      billing: body.billing,
      clientIp: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || undefined,
    });
    return NextResponse.json({ success: true, data }, { status: data.outcome === "PENDING_RECOVERY" ? 202 : data.outcome === "FAILED" ? 422 : 200, headers: { ...NO_STORE, "X-Correlation-Id": correlationId } });
  } catch (error) {
    if (error instanceof QuotaGatewayError) return fail(error.status, error.code, error.message, error.details);
    console.error("[Quota Gateway Payment]", error instanceof Error ? error.name : "unknown");
    return fail(500, "INTERNAL_ERROR", "No fue posible procesar el pago por pasarela.");
  }
}

function buildLocalProvider() {
  if (isAdvanceQuotasSimulationEnabled()) {
    const scenario = (process.env.ADVANCE_QUOTAS_GATEWAY_MOCK_SCENARIO ?? "PAID").toUpperCase();
    const normalized: MockPaymentScenario = scenario === "FAILED" || scenario === "PENDING" ? scenario : "PAID";
    return new MockPaymentProvider(normalized);
  }
  return new NiubizPaymentProvider(paymentConfig.niubiz, paymentConfig.environment);
}

function positiveInt(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function resolveCorrelationId(request: Request): string {
  const incoming = request.headers.get("x-correlation-id")?.trim();
  if (incoming && /^[A-Za-z0-9_-]{8,64}$/.test(incoming)) return incoming;
  return randomUUID();
}
