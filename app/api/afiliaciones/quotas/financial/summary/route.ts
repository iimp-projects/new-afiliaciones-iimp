import { NextRequest } from "next/server";
import { requireApiPermission } from "@/modules/auth/context/api-authorization";
import { assertQuotaFinancialV2Enabled } from "@/modules/afiliaciones/quotas/Config/QuotaFinancialConfig";
import { QuotaFinancialSummaryService } from "@/modules/afiliaciones/quotas/Services/QuotaFinancialSummaryService";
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
    enforceFinancialRateLimit(user.id, "summary", 30);
    const data = await new QuotaFinancialSummaryService().getSummary();
    return financialOk(data, correlationId);
  } catch (error) {
    return financialError(error, correlationId);
  }
}
