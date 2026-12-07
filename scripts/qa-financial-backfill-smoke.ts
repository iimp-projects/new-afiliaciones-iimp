import "dotenv/config";
import { config } from "dotenv";
import { AssociatesApiClient } from "@/modules/afiliaciones/associates-integration/Clients/AssociatesApiClient";
import { PrismaQuotaFinancialBackfillRepository } from "@/modules/afiliaciones/quotas/Repositories/PrismaQuotaFinancialBackfillRepository";
import { PrismaQuotaRepository } from "@/modules/afiliaciones/quotas/Repositories/PrismaQuotaRepository";
import { QuotaFinancialBackfillService } from "@/modules/afiliaciones/quotas/Services/QuotaFinancialBackfillService";
import { QuotaFinancialIngestionService } from "@/modules/afiliaciones/quotas/Services/QuotaFinancialIngestionService";
import { QuotaFinancialReconciliationService } from "@/modules/afiliaciones/quotas/Services/QuotaFinancialReconciliationService";
import { QuotaSieClient } from "@/modules/afiliaciones/quotas/Services/QuotaSieClient";

config({ path: ".env.local", override: true });

const mode = process.argv[2] ?? "preview";
const codes = (process.argv[3] ?? "00205").split(",").map((item) => item.trim()).filter(Boolean);

async function main() {
  const repository = new PrismaQuotaFinancialBackfillRepository();
  const sie = new QuotaSieClient(new AssociatesApiClient());
  const ingestion = new QuotaFinancialIngestionService(new PrismaQuotaRepository());
  const backfill = new QuotaFinancialBackfillService(repository, sie, ingestion, repository);

  if (mode === "preview") {
    const preview = await backfill.preview({ socCods: codes, limit: Math.max(1, codes.length), allowHistoricalInsert: false });
    console.log(JSON.stringify(preview, null, 2));
    return;
  }

  if (mode === "execute") {
    const result = await backfill.execute({
      socCods: codes,
      limit: Math.max(1, codes.length),
      allowHistoricalInsert: false,
      actorUserId: 1,
      correlationId: "QA-FINANCIAL-" + Date.now(),
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (mode === "reconcile") {
    const reconciliation = new QuotaFinancialReconciliationService(repository, sie, ingestion);
    const report = await reconciliation.report({ socCods: codes, limit: Math.max(1, codes.length) });
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  throw new Error("Modo no soportado: " + mode);
}

main().catch((error) => {
  console.error("[qa-financial-backfill-smoke] Fallo.");
  if (error instanceof Error) console.error(error.message);
  process.exitCode = 1;
});
