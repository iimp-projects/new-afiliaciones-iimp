import { NextResponse } from "next/server";
import { ApiAuthorizationError, requireApiPermission } from "@/modules/auth/context/api-authorization";
import { AssociateIntegrationCorrectionService, IntegrationCorrectionError } from "@/modules/afiliaciones/associates-integration/Services/AssociateIntegrationCorrectionService";
import { AssociatesIntegrationService } from "@/modules/afiliaciones/associates-integration/Services/AssociatesIntegrationService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function errorResponse(error: unknown) {
  if (error instanceof IntegrationCorrectionError) {
    return NextResponse.json({ success: false, message: error.message }, { status: error.status });
  }
  if (error instanceof ApiAuthorizationError) {
    return NextResponse.json({ success: false, message: error.message }, { status: error.status });
  }
  return NextResponse.json({ success: false, message: error instanceof Error ? error.message : "No fue posible procesar la corrección." }, { status: 500 });
}

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireApiPermission("read", "quotas");
  } catch (error) {
    return errorResponse(error);
  }
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id < 1) return NextResponse.json({ success: false, message: "Integración no encontrada." }, { status: 404 });
  try {
    const data = await new AssociateIntegrationCorrectionService().getCorrectionData(id);
    return NextResponse.json({ success: true, data }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  let user: Awaited<ReturnType<typeof requireApiPermission>>;
  try {
    user = await requireApiPermission("sync", "quotas");
  } catch (error) {
    return errorResponse(error);
  }
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id < 1) return NextResponse.json({ success: false, message: "Integración no encontrada." }, { status: 404 });
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return NextResponse.json({ success: false, message: "Solicitud inválida." }, { status: 400 });
    const result = await new AssociateIntegrationCorrectionService().correctFailedIntegration(id, body, user.id);
    const detail = await new AssociatesIntegrationService().detailAdmin(id);
    return NextResponse.json({ success: true, data: detail ?? result });
  } catch (error) {
    return errorResponse(error);
  }
}
