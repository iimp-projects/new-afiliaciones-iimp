import { NextResponse } from "next/server";
import { ApiAuthorizationError, requireApiPermission } from "@/modules/auth/context/api-authorization";
import { AssociatesIntegrationService } from "@/modules/afiliaciones/associates-integration/Services/AssociatesIntegrationService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ personId: string }> }) {
  try {
    await requireApiPermission("read", "quotas");
  } catch (error) {
    const status = error instanceof ApiAuthorizationError ? error.status : 403;
    return NextResponse.json({ success: false, message: error instanceof ApiAuthorizationError ? error.message : "No autorizado." }, { status });
  }
  const personId = Number((await params).personId);
  if (!Number.isInteger(personId) || personId < 1) {
    return NextResponse.json({ success: false, message: "Identificador inválido." }, { status: 400 });
  }
  const yearParam = new URL(request.url).searchParams.get("year");
  const year = yearParam != null && /^\d{4}$/.test(yearParam) ? Number(yearParam) : undefined;
  try {
    const data = await new AssociatesIntegrationService().detailAdminByInscription(personId, year);
    return NextResponse.json({ success: true, data }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ success: false, message: error instanceof Error ? error.message : "No fue posible consultar la integración SIE." }, { status: 500 });
  }
}
