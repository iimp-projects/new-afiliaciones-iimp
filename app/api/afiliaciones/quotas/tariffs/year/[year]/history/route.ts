import { NextRequest } from "next/server";
import { requireApiPermission } from "@/modules/auth/context/api-authorization";
import { assertQuotaTariffsEnabled } from "@/modules/afiliaciones/quotas/tariffs/Config/QuotaTariffsConfig";
import { yearParamSchema } from "@/modules/afiliaciones/quotas/tariffs/Schemas/quotaTariff.schema";
import { PrismaQuotaTariffRepository } from "@/modules/afiliaciones/quotas/tariffs/Repositories/PrismaQuotaTariffRepository";
import { QuotaTariffQueryService } from "@/modules/afiliaciones/quotas/tariffs/Services/QuotaTariffQueryService";
import {
  enforceRateLimit,
  jsonError,
  okResponse,
  resolveCorrelationId,
} from "@/modules/afiliaciones/quotas/tariffs/Services/quotaTariffApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: Promise<{ year: string }> }) {
  const correlationId = resolveCorrelationId(request);
  try {
    const user = await requireApiPermission("read", "quota-tariffs");
    assertQuotaTariffsEnabled();
    enforceRateLimit(user.id, "history-year", 60);
    const { year } = yearParamSchema.parse(await params);
    const service = new QuotaTariffQueryService(new PrismaQuotaTariffRepository());
    return okResponse(await service.getHistoryByYear(year), correlationId);
  } catch (error) {
    return jsonError(error, correlationId);
  }
}
