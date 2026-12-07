import "dotenv/config";
import { config } from "dotenv";
import { prisma } from "@/lib/prisma";
import { PrismaQuotaTariffRepository } from "@/modules/afiliaciones/quotas/tariffs/Repositories/PrismaQuotaTariffRepository";
import { QuotaTariffImportService } from "@/modules/afiliaciones/quotas/tariffs/Services/QuotaTariffImportService";
import { QuotaTariffReconciliationService } from "@/modules/afiliaciones/quotas/tariffs/Services/QuotaTariffReconciliationService";
import { SieSqlServerTariffSource } from "@/modules/afiliaciones/quotas/tariffs/Services/SieSqlServerTariffSource";

config({ path: ".env.local" });

const command = (process.argv[2] ?? "preview").toLowerCase();
const correlationId = `cli-tariffs-${Date.now()}`;

async function main() {
  const source = new SieSqlServerTariffSource();
  const repository = new PrismaQuotaTariffRepository();

  if (command === "source") {
    const rows = await source.fetchLegacyTariffs();
    const years = rows.map((row) => row.year).filter((year): year is number => year != null);
    console.log(JSON.stringify({
      rows: rows.length,
      firstYear: Math.min(...years),
      lastYear: Math.max(...years),
      collaboratorPresent: rows.filter((row) => row.amountColaborador != null).length,
      egPresent: rows.filter((row) => row.amountEg != null).length,
    }, null, 2));
    return;
  }

  if (command === "preview") {
    const service = new QuotaTariffImportService(repository, source);
    const preview = await service.preview();
    console.log(JSON.stringify({
      annualConfigurations: preview.annualConfigurations,
      variantsPresent: preview.variantsPresent,
      normalizedTariffs: preview.normalizedTariffs,
      missingInSource: preview.missingInSource,
      counts: preview.counts,
      issues: preview.issues.map((issue) => ({ code: issue.code, severity: issue.severity, year: issue.legacyYear, column: issue.legacyColumn })),
    }, null, 2));
    return;
  }

  if (command === "execute") {
    const service = new QuotaTariffImportService(repository, source);
    const result = await service.execute({ id: 1 }, { correlationId, endpoint: "cli", httpMethod: "CLI" });
    console.log(JSON.stringify({
      runId: result.runId,
      status: result.status,
      rowsRead: result.rowsRead,
      rowsExpected: result.rowsExpected,
      rowsInserted: result.rowsInserted,
      rowsUpdated: result.rowsUpdated,
      rowsUnchanged: result.rowsUnchanged,
      conflicts: result.conflicts,
      issues: result.issues.length,
    }, null, 2));
    return;
  }

  if (command === "reconcile") {
    const service = new QuotaTariffReconciliationService(repository, source);
    const report = await service.report();
    console.log(JSON.stringify({
      source: report.source,
      target: report.target,
      matched: report.matched,
      explained: report.explained,
      unexplained: report.unexplained,
      differences: report.differences.length,
      notes: report.notes.length,
      byCode: report.byCode,
    }, null, 2));
    return;
  }

  console.error(`Comando no reconocido: ${command}. Usa source|preview|execute|reconcile.`);
  process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error("[quota-tariffs-import] Falló el comando.");
    if (error instanceof Error) console.error(error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
