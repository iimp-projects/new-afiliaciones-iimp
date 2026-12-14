import { NextRequest } from "next/server";
import { requireApiPermission } from "@/modules/auth/context/api-authorization";
import { assertQuotaFinancialV2Enabled } from "@/modules/afiliaciones/quotas/Config/QuotaFinancialConfig";
import { assertSieQuotaReadsAllowed } from "@/modules/afiliaciones/quotas/Config/QuotaSourceConfig";
import { AssociatesApiClient } from "@/modules/afiliaciones/associates-integration/Clients/AssociatesApiClient";
import { PrismaQuotaFinancialBackfillRepository } from "@/modules/afiliaciones/quotas/Repositories/PrismaQuotaFinancialBackfillRepository";
import { PrismaQuotaRepository } from "@/modules/afiliaciones/quotas/Repositories/PrismaQuotaRepository";
import { QuotaFinancialIngestionService } from "@/modules/afiliaciones/quotas/Services/QuotaFinancialIngestionService";
import { QuotaFinancialReconciliationService } from "@/modules/afiliaciones/quotas/Services/QuotaFinancialReconciliationService";
import { QuotaSieClient } from "@/modules/afiliaciones/quotas/Services/QuotaSieClient";
import {
  enforceFinancialRateLimit,
  financialError,
  financialOk,
  resolveFinancialCorrelationId,
} from "@/modules/afiliaciones/quotas/Services/quotaFinancialApi";
import { financialReconciliationQuerySchema, parseSocCods } from "@/modules/afiliaciones/quotas/Validators/quotaFinancial.validator";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const correlationId = resolveFinancialCorrelationId(request);
  try {
    const user = await requireApiPermission("read", "quotas");
    assertQuotaFinancialV2Enabled();
    assertSieQuotaReadsAllowed();
    enforceFinancialRateLimit(user.id, "reconcile", 10);
    const query = financialReconciliationQuerySchema.parse(Object.fromEntries(request.nextUrl.searchParams));
    const repository = new PrismaQuotaFinancialBackfillRepository();
    const service = new QuotaFinancialReconciliationService(
      repository,
      new QuotaSieClient(new AssociatesApiClient()),
      new QuotaFinancialIngestionService(new PrismaQuotaRepository()),
    );
    const data = await service.report({ limit: query.limit, offset: query.offset, socCods: parseSocCods(query.socCods) });
    return financialOk(data, correlationId);
  } catch (error) {
    return financialError(error, correlationId);
  }
}
