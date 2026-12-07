import { NextRequest } from "next/server";
import { requireApiPermission } from "@/modules/auth/context/api-authorization";
import { PrismaQuotaTariffRepository } from "@/modules/afiliaciones/quotas/tariffs/Repositories/PrismaQuotaTariffRepository";
import { QuotaTariffImportService } from "@/modules/afiliaciones/quotas/tariffs/Services/QuotaTariffImportService";
import { SieSqlServerTariffSource } from "@/modules/afiliaciones/quotas/tariffs/Services/SieSqlServerTariffSource";
import {
  enforceRateLimit,
  jsonError,
  okResponse,
  resolveCorrelationId,
} from "@/modules/afiliaciones/quotas/tariffs/Services/quotaTariffApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const correlationId = resolveCorrelationId(request);
  try {
    const user = await requireApiPermission("import", "quota-tariffs");
    enforceRateLimit(user.id, "import-preview", 10);
    const service = new QuotaTariffImportService(new PrismaQuotaTariffRepository(), new SieSqlServerTariffSource());
    return okResponse(await service.preview(), correlationId);
  } catch (error) {
    return jsonError(error, correlationId);
  }
}
