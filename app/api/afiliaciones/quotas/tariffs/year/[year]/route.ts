import { NextRequest } from "next/server";
import { requireApiPermission } from "@/modules/auth/context/api-authorization";
import { assertQuotaTariffsEnabled } from "@/modules/afiliaciones/quotas/tariffs/Config/QuotaTariffsConfig";
import { updateYearConfigSchema, yearParamSchema } from "@/modules/afiliaciones/quotas/tariffs/Schemas/quotaTariff.schema";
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

export async function GET(request: NextRequest, { params }: { params: Promise<{ year: string }> }) {
  const correlationId = resolveCorrelationId(request);
  try {
    const user = await requireApiPermission("read", "quota-tariffs");
    assertQuotaTariffsEnabled();
    enforceRateLimit(user.id, "year", 60);
    const { year } = yearParamSchema.parse(await params);
    const service = new QuotaTariffQueryService(new PrismaQuotaTariffRepository());
    return okResponse(await service.requireYear(year), correlationId);
  } catch (error) {
    return jsonError(error, correlationId);
  }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ year: string }> }) {
  const correlationId = resolveCorrelationId(request);
  try {
    const user = await requireApiPermission("update", "quota-tariffs");
    enforceRateLimit(user.id, "update-year", 20);
    const { year } = yearParamSchema.parse(await params);
    const body = updateYearConfigSchema.parse(await readJson(request));
    if (body.year !== year) {
      throw new Error("El año de la ruta y del cuerpo no coinciden.");
    }
    const service = new QuotaTariffManagementService(new PrismaQuotaTariffRepository());
    const data = await service.updateYearConfig(
      { id: user.id },
      { ...body, colaborador: body.colaborador ?? null },
      { correlationId, endpoint: request.nextUrl.pathname, httpMethod: "PUT" },
    );
    return okResponse(data, correlationId);
  } catch (error) {
    return jsonError(error, correlationId);
  }
}
