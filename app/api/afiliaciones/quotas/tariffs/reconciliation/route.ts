import { NextRequest } from "next/server";
import { requireApiPermission } from "@/modules/auth/context/api-authorization";
import { PrismaQuotaTariffRepository } from "@/modules/afiliaciones/quotas/tariffs/Repositories/PrismaQuotaTariffRepository";
import { QuotaTariffReconciliationService } from "@/modules/afiliaciones/quotas/tariffs/Services/QuotaTariffReconciliationService";
import { SieSqlServerTariffSource } from "@/modules/afiliaciones/quotas/tariffs/Services/SieSqlServerTariffSource";
import {
  enforceRateLimit,
  jsonError,
  okResponse,
  resolveCorrelationId,
} from "@/modules/afiliaciones/quotas/tariffs/Services/quotaTariffApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const correlationId = resolveCorrelationId(request);
  try {
    const user = await requireApiPermission("reconcile", "quota-tariffs");
    enforceRateLimit(user.id, "reconcile", 10);
    const service = new QuotaTariffReconciliationService(new PrismaQuotaTariffRepository(), new SieSqlServerTariffSource());
    return okResponse(await service.report(), correlationId);
  } catch (error) {
    return jsonError(error, correlationId);
  }
}
