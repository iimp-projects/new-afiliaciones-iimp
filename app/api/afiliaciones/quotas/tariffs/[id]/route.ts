import { NextRequest } from "next/server";
import { requireApiPermission } from "@/modules/auth/context/api-authorization";
import { assertQuotaTariffsEnabled } from "@/modules/afiliaciones/quotas/tariffs/Config/QuotaTariffsConfig";
import { idParamSchema, updateSingleTariffSchema } from "@/modules/afiliaciones/quotas/tariffs/Schemas/quotaTariff.schema";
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

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const correlationId = resolveCorrelationId(request);
  try {
    const user = await requireApiPermission("read", "quota-tariffs");
    assertQuotaTariffsEnabled();
    enforceRateLimit(user.id, "detail", 60);
    const { id } = idParamSchema.parse(await params);
    const service = new QuotaTariffQueryService(new PrismaQuotaTariffRepository());
    return okResponse(await service.getById(id), correlationId);
  } catch (error) {
    return jsonError(error, correlationId);
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const correlationId = resolveCorrelationId(request);
  try {
    const user = await requireApiPermission("update", "quota-tariffs");
    enforceRateLimit(user.id, "update", 20);
    const { id } = idParamSchema.parse(await params);
    const body = updateSingleTariffSchema.parse(await readJson(request));
    const service = new QuotaTariffManagementService(new PrismaQuotaTariffRepository());
    const data = await service.updateSingleTariff(
      { id: user.id },
      id,
      { amount: body.amount, currency: body.currency, reason: body.reason },
      { correlationId, endpoint: request.nextUrl.pathname, httpMethod: "PATCH" },
    );
    return okResponse(data, correlationId);
  } catch (error) {
    return jsonError(error, correlationId);
  }
}
