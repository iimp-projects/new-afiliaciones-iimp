import { NextRequest } from "next/server";
import { requireApiPermission } from "@/modules/auth/context/api-authorization";
import { assertQuotaTariffsEnabled } from "@/modules/afiliaciones/quotas/tariffs/Config/QuotaTariffsConfig";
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

export async function GET(request: NextRequest) {
  const correlationId = resolveCorrelationId(request);
  try {
    const user = await requireApiPermission("read", "quota-tariffs");
    assertQuotaTariffsEnabled();
    enforceRateLimit(user.id, "import-runs", 30);
    const page = Math.max(1, Number(request.nextUrl.searchParams.get("page") ?? "1") || 1);
    const pageSize = Math.min(50, Math.max(1, Number(request.nextUrl.searchParams.get("pageSize") ?? "10") || 10));
    const service = new QuotaTariffQueryService(new PrismaQuotaTariffRepository());
    const data = await service.listImportRuns(page, pageSize);
    return okResponse({ items: data.runs, meta: { page, pageSize, total: data.total } }, correlationId);
  } catch (error) {
    return jsonError(error, correlationId);
  }
}
