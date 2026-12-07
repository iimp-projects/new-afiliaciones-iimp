import { NextRequest } from "next/server";
import { requireApiPermission } from "@/modules/auth/context/api-authorization";
import { importExecuteSchema } from "@/modules/afiliaciones/quotas/tariffs/Schemas/quotaTariff.schema";
import { PrismaQuotaTariffRepository } from "@/modules/afiliaciones/quotas/tariffs/Repositories/PrismaQuotaTariffRepository";
import { QuotaTariffImportService } from "@/modules/afiliaciones/quotas/tariffs/Services/QuotaTariffImportService";
import { SieSqlServerTariffSource } from "@/modules/afiliaciones/quotas/tariffs/Services/SieSqlServerTariffSource";
import {
  enforceRateLimit,
  jsonError,
  okResponse,
  readJson,
  resolveCorrelationId,
} from "@/modules/afiliaciones/quotas/tariffs/Services/quotaTariffApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const correlationId = resolveCorrelationId(request);
  try {
    const user = await requireApiPermission("import", "quota-tariffs");
    enforceRateLimit(user.id, "import-execute", 3);
    importExecuteSchema.parse(await readJson(request));
    const service = new QuotaTariffImportService(new PrismaQuotaTariffRepository(), new SieSqlServerTariffSource());
    const data = await service.execute(
      { id: user.id },
      { correlationId, endpoint: request.nextUrl.pathname, httpMethod: "POST" },
    );
    return okResponse(data, correlationId);
  } catch (error) {
    return jsonError(error, correlationId);
  }
}
