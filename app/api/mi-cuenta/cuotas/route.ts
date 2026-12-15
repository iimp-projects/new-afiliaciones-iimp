import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { contextService } from "@/modules/auth/context/service";
import { isAdvanceQuotasEnabled, isAdvanceQuotasGatewayEnabled, isAdvanceQuotasSimulationEnabled } from "@/modules/afiliaciones/quotas/Config/QuotaAdvanceConfig";
import { paymentConfig } from "@/modules/afiliaciones/payments/Config/PaymentConfig";
import { MockPaymentProvider, type MockPaymentScenario } from "@/modules/afiliaciones/payments/Providers/MockPaymentProvider";
import { NiubizPaymentProvider } from "@/modules/afiliaciones/payments/Providers/NiubizPaymentProvider";
import { AssociateQuotaPaymentService, QuotaAdvancePaymentError } from "@/modules/afiliaciones/quotas/Services/AssociateQuotaPaymentService";
import { QuotaGatewayError, AssociateQuotaGatewayService } from "@/modules/afiliaciones/quotas/Services/AssociateQuotaGatewayService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store, no-cache, must-revalidate", Pragma: "no-cache", Expires: "0" };

async function affiliatePersonId(): Promise<number | null> {
  const user = await contextService.requireAffiliate();
  const row = await prisma.user.findUnique({ where: { id: user.id }, select: { personId: true } });
  return row?.personId ?? null;
}

export async function GET() {
  if (!isAdvanceQuotasEnabled()) {
    return NextResponse.json({ success: false, code: "FEATURE_DISABLED", message: "La gestión de cuotas está deshabilitada hasta su certificación." }, { status: 503, headers: NO_STORE });
  }
  try {
    const personId = await affiliatePersonId();
    if (!personId) return NextResponse.json({ success: false, message: "La cuenta no tiene un asociado vinculado." }, { status: 404, headers: NO_STORE });
    const data = await new AssociateQuotaPaymentService().preview(personId);
    return NextResponse.json({ success: true, data }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof QuotaAdvancePaymentError) return NextResponse.json({ success: false, code: error.code, message: error.message }, { status: error.status, headers: NO_STORE });
    return NextResponse.json({ success: false, message: "No fue posible consultar tus cuotas." }, { status: 403, headers: NO_STORE });
  }
}

export async function POST(request: Request) {
  if (!isAdvanceQuotasGatewayEnabled()) {
    return NextResponse.json({ success: false, code: "FEATURE_DISABLED", message: "El pago en línea de cuotas está deshabilitado hasta su certificación." }, { status: 503, headers: NO_STORE });
  }
  try {
    const personId = await affiliatePersonId();
    if (!personId) return NextResponse.json({ success: false, message: "La cuenta no tiene un asociado vinculado." }, { status: 404, headers: NO_STORE });
    const body = await request.json() as Record<string, unknown>;
    const quotaIds = Array.isArray(body.quotaIds) ? body.quotaIds.map(Number) : [];
    const idempotencyKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey : "";
    const service = new AssociateQuotaGatewayService({ provider: portalProvider() });
    const data = await service.initiate({ personId, idempotencyKey, quotaIds, billing: body.billing });
    return NextResponse.json({ success: true, data }, { status: data.outcome === "PENDING_RECOVERY" ? 202 : data.outcome === "FAILED" ? 422 : 200, headers: NO_STORE });
  } catch (error) {
    if (error instanceof QuotaGatewayError) return NextResponse.json({ success: false, code: error.code, message: error.message }, { status: error.status, headers: NO_STORE });
    return NextResponse.json({ success: false, message: "No fue posible iniciar el pago en línea." }, { status: 403, headers: NO_STORE });
  }
}

function portalProvider() {
  if (isAdvanceQuotasSimulationEnabled()) {
    const scenario = (process.env.ADVANCE_QUOTAS_GATEWAY_MOCK_SCENARIO ?? "PAID").toUpperCase();
    const normalized: MockPaymentScenario = scenario === "FAILED" || scenario === "PENDING" ? scenario : "PAID";
    return new MockPaymentProvider(normalized);
  }
  return new NiubizPaymentProvider(paymentConfig.niubiz, paymentConfig.environment);
}
