import { NextRequest } from "next/server";
import { requireApiPermission } from "@/modules/auth/context/api-authorization";
import { assertQuotaTariffsEnabled } from "@/modules/afiliaciones/quotas/tariffs/Config/QuotaTariffsConfig";
import { createYearConfigSchema, tariffListQuerySchema } from "@/modules/afiliaciones/quotas/tariffs/Schemas/quotaTariff.schema";
import { PrismaQuotaTariffRepository } from "@/modules/afiliaciones/quotas/tariffs/Repositories/PrismaQuotaTariffRepository";
import { QuotaTariffManagementService } from "@/modules/afiliaciones/quotas/tariffs/Services/QuotaTariffManagementService";
import { QuotaTariffQueryService } from "@/modules/afiliaciones/quotas/tariffs/Services/QuotaTariffQueryService";
import {
  enforceRateLimit,
  jsonError,
  okResponse,
  readJson,
  resolveCorrelationId,
} from "@/modules/afiliaciones/quotas/tariffs/Services/quotaTariffApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const correlationId = resolveCorrelationId(request);
  try {
    const user = await requireApiPermission("read", "quota-tariffs");
    assertQuotaTariffsEnabled();
    enforceRateLimit(user.id, "list", 60);
    const query = tariffListQuerySchema.parse(Object.fromEntries(request.nextUrl.searchParams));
    const service = new QuotaTariffQueryService(new PrismaQuotaTariffRepository());
    const data = await service.list({
      page: query.page,
      pageSize: query.pageSize,
      year: query.year,
      status: query.status,
      currency: query.currency,
      search: query.search,
    });
    return okResponse(data, correlationId);
  } catch (error) {
    return jsonError(error, correlationId);
  }
}

export async function POST(request: NextRequest) {
  const correlationId = resolveCorrelationId(request);
  try {
    const user = await requireApiPermission("create", "quota-tariffs");
    enforceRateLimit(user.id, "create", 20);
    const body = createYearConfigSchema.parse(await readJson(request));
    const service = new QuotaTariffManagementService(new PrismaQuotaTariffRepository());
    const data = await service.createYearConfig(
      { id: user.id },
      { ...body, colaborador: body.colaborador ?? null },
      { correlationId, endpoint: request.nextUrl.pathname, httpMethod: "POST" },
    );
    return okResponse(data, correlationId, 201);
  } catch (error) {
    return jsonError(error, correlationId);
  }
}
