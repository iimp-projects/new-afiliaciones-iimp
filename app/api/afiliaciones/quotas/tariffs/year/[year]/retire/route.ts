import { NextRequest } from "next/server";
import { requireApiPermission } from "@/modules/auth/context/api-authorization";
import { retireYearConfigSchema, yearParamSchema } from "@/modules/afiliaciones/quotas/tariffs/Schemas/quotaTariff.schema";
import { PrismaQuotaTariffRepository } from "@/modules/afiliaciones/quotas/tariffs/Repositories/PrismaQuotaTariffRepository";
import { QuotaTariffManagementService } from "@/modules/afiliaciones/quotas/tariffs/Services/QuotaTariffManagementService";
import {
  enforceRateLimit,
  jsonError,
  okResponse,
  readJson,
  resolveCorrelationId,
} from "@/modules/afiliaciones/quotas/tariffs/Services/quotaTariffApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, { params }: { params: Promise<{ year: string }> }) {
  const correlationId = resolveCorrelationId(request);
  try {
    const user = await requireApiPermission("retire", "quota-tariffs");
    enforceRateLimit(user.id, "retire-year", 10);
    const { year } = yearParamSchema.parse(await params);
    const body = retireYearConfigSchema.parse(await readJson(request));
    const service = new QuotaTariffManagementService(new PrismaQuotaTariffRepository());
    const data = await service.retireYearConfig(
      { id: user.id },
      year,
      body.reason,
      { correlationId, endpoint: request.nextUrl.pathname, httpMethod: "POST" },
    );
    return okResponse(data, correlationId);
  } catch (error) {
    return jsonError(error, correlationId);
  }
}
