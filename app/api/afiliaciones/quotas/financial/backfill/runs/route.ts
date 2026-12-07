import { NextRequest } from "next/server";
import { requireApiPermission } from "@/modules/auth/context/api-authorization";
import { assertQuotaFinancialV2Enabled } from "@/modules/afiliaciones/quotas/Config/QuotaFinancialConfig";
import { PrismaQuotaFinancialBackfillRepository } from "@/modules/afiliaciones/quotas/Repositories/PrismaQuotaFinancialBackfillRepository";
import {
  enforceFinancialRateLimit,
  financialError,
  financialOk,
  resolveFinancialCorrelationId,
} from "@/modules/afiliaciones/quotas/Services/quotaFinancialApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const correlationId = resolveFinancialCorrelationId(request);
  try {
    const user = await requireApiPermission("read", "quotas");
    assertQuotaFinancialV2Enabled();
    enforceFinancialRateLimit(user.id, "backfill-runs", 30);
    const page = Math.max(1, Number(request.nextUrl.searchParams.get("page") ?? "1") || 1);
    const pageSize = Math.min(50, Math.max(1, Number(request.nextUrl.searchParams.get("pageSize") ?? "10") || 10));
    const repository = new PrismaQuotaFinancialBackfillRepository();
    const data = await repository.listRuns(page, pageSize);
    return financialOk({ items: data.runs, meta: { page, pageSize, total: data.total } }, correlationId);
  } catch (error) {
    return financialError(error, correlationId);
  }
}
