import { NextResponse } from "next/server";
import { ApiAuthorizationError, requireApiPermission } from "@/modules/auth/context/api-authorization";
import { AssociatesIntegrationService } from "@/modules/afiliaciones/associates-integration/Services/AssociatesIntegrationService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(_: Request, { params }: { params: Promise<{ id: string }> }) {
  let user: Awaited<ReturnType<typeof requireApiPermission>>;
  try {
    user = await requireApiPermission("sync", "quotas");
  } catch (error) {
    const status = error instanceof ApiAuthorizationError ? error.status : 403;
    return NextResponse.json({ success: false, message: error instanceof ApiAuthorizationError ? error.message : "No autorizado." }, { status });
  }
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id < 1) {
    return NextResponse.json({ success: false, message: "Integración no encontrada." }, { status: 404 });
  }
  try {
    const result = await new AssociatesIntegrationService().retryManual(id, user.id);
    return NextResponse.json({ success: true, data: result ? { id: result.id, status: result.status, attempts: result.attempts } : null });
  } catch (error) {
    const status = error instanceof Error && "status" in error ? Number((error as { status: number }).status) : 500;
    return NextResponse.json({ success: false, message: error instanceof Error ? error.message : "No fue posible reenviar el payload a SIE." }, { status });
  }
}
