import { NextRequest } from "next/server";
import { requireApiPermission } from "@/modules/auth/context/api-authorization";
import { assertQuotaFinancialUpdatesAllowed, assertSieQuotaReadsAllowed } from "@/modules/afiliaciones/quotas/Config/QuotaSourceConfig";
import { AssociatesApiClient } from "@/modules/afiliaciones/associates-integration/Clients/AssociatesApiClient";
import { PrismaQuotaFinancialBackfillRepository } from "@/modules/afiliaciones/quotas/Repositories/PrismaQuotaFinancialBackfillRepository";
import { PrismaQuotaRepository } from "@/modules/afiliaciones/quotas/Repositories/PrismaQuotaRepository";
import { QuotaFinancialBackfillService } from "@/modules/afiliaciones/quotas/Services/QuotaFinancialBackfillService";
import { QuotaFinancialIngestionService } from "@/modules/afiliaciones/quotas/Services/QuotaFinancialIngestionService";
import { QuotaSieClient } from "@/modules/afiliaciones/quotas/Services/QuotaSieClient";
import {
  enforceFinancialRateLimit,
  financialError,
  financialOk,
  readFinancialJson,
  resolveFinancialCorrelationId,
} from "@/modules/afiliaciones/quotas/Services/quotaFinancialApi";
import { financialBackfillRequestSchema } from "@/modules/afiliaciones/quotas/Validators/quotaFinancial.validator";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const correlationId = resolveFinancialCorrelationId(request);
  try {
    const user = await requireApiPermission("sync", "quotas");
    assertSieQuotaReadsAllowed();
    assertQuotaFinancialUpdatesAllowed();
    enforceFinancialRateLimit(user.id, "backfill-execute", 3);
    const body = financialBackfillRequestSchema.parse(await readFinancialJson(request));
    const repository = new PrismaQuotaFinancialBackfillRepository();
    const service = new QuotaFinancialBackfillService(
      repository,
      new QuotaSieClient(new AssociatesApiClient()),
      new QuotaFinancialIngestionService(new PrismaQuotaRepository()),
      repository,
    );
    const data = await service.execute({
      limit: body.limit,
      offset: body.offset,
      socCods: body.socCods,
      allowHistoricalInsert: body.allowHistoricalInsert,
      resumeRunId: body.resumeRunId,
      actorUserId: user.id,
      correlationId,
    });
    return financialOk(data, correlationId);
  } catch (error) {
    return financialError(error, correlationId);
  }
}
