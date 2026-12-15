import { NextRequest, NextResponse } from "next/server";
import { OperationalAlertStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { apiAuthorizationStatus, requireApiPermission } from "@/modules/auth/context/api-authorization";
import { ExpedienteRepository } from "@/modules/afiliaciones/expedientes/Repositories/ExpedienteRepository";
import { ExpedienteMapper } from "@/modules/afiliaciones/expedientes/Mappers/ExpedienteMapper";

export const runtime = "nodejs";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireApiPermission("read", "applications");
    const { id } = await params;
    const applicationId = Number(id);
    if (!Number.isSafeInteger(applicationId) || applicationId < 1) {
      return NextResponse.json({ success: false, message: "Expediente inválido." }, { status: 400 });
    }
    const record = await new ExpedienteRepository().getCardById(applicationId);
    if (!record) {
      return NextResponse.json({ success: false, message: "Expediente no encontrado." }, { status: 404 });
    }

    const alertGroups = await prisma.operationalAlertTracking.groupBy({
      by: ["severity"],
      where: {
        applicationId,
        status: { in: [OperationalAlertStatus.ACTIVE, OperationalAlertStatus.IN_PROGRESS] },
      },
      _count: { _all: true },
    });
    const alertSummary = { total: 0, critical: 0, warning: 0, highestSeverity: null as "CRITICAL" | "WARNING" | null };
    for (const group of alertGroups) {
      const count = group._count._all;
      alertSummary.total += count;
      if (group.severity === "CRITICAL") {
        alertSummary.critical += count;
        alertSummary.highestSeverity = "CRITICAL";
      } else if (group.severity === "WARNING") {
        alertSummary.warning += count;
        if (!alertSummary.highestSeverity) alertSummary.highestSeverity = "WARNING";
      }
    }

    const card = await ExpedienteMapper.toCardData({ ...record, operationalAlerts: alertSummary });
    return NextResponse.json({ success: true, data: card }, { headers: { "Cache-Control": "no-store" } });
  } catch (error: unknown) {
    console.error("[Expediente Card API Error]:", error);
    const status = apiAuthorizationStatus(error);
    return NextResponse.json(
      { success: false, message: status < 500 ? "No autorizado." : "No se pudo abrir el expediente." },
      { status },
    );
  }
}
