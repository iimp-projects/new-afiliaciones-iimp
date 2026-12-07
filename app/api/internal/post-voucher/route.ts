import { NextResponse } from "next/server";
import { ManualPostVoucherTaskService } from "@/modules/afiliaciones/payments/Services/ManualPostVoucherTaskService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Trigger interno para el worker de tareas post-voucher (systemd timer).
 * Protegido por OPS_WORKER_TOKEN. No expone datos; solo procesa tareas pendientes.
 */
export async function POST(request: Request) {
  const expected = process.env.OPS_WORKER_TOKEN?.trim();
  if (!expected) return NextResponse.json({ success: false, message: "OPS_WORKER_TOKEN no configurado." }, { status: 503 });
  const auth = request.headers.get("authorization") ?? "";
  if (auth !== `Bearer ${expected}`) return NextResponse.json({ success: false, message: "No autorizado." }, { status: 401 });

  const raw = Number(new URL(request.url).searchParams.get("limit") ?? "100");
  const limit = Number.isSafeInteger(raw) && raw > 0 ? Math.min(raw, 500) : 100;
  try {
    const data = await new ManualPostVoucherTaskService().processPending(limit);
    return NextResponse.json({ success: true, data }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ success: false, message: "No fue posible procesar tareas." }, { status: 500 });
  }
}
