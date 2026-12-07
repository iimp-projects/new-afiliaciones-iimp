/**
 * SIE-ASOCIADOS-MANUAL-VOUCHER-02 — diagnóstico de solo lectura del outbox histórico.
 *
 * Clasifica los snapshots de associate_integrations y NO realiza escrituras ni
 * llamadas al SIE. Uso:
 *   SNAPSHOT_DIAG_LIMIT=1000 npx tsx scripts/sie-associate-snapshot-diagnostic.ts
 */
import "dotenv/config";
import { AssociateSnapshotHistoricalDiagnosticService } from "../modules/afiliaciones/associates-integration/Services/AssociateSnapshotHistoricalDiagnostic";

async function main(): Promise<void> {
  const limit = Number(process.env.SNAPSHOT_DIAG_LIMIT ?? "1000");
  const service = new AssociateSnapshotHistoricalDiagnosticService();
  const report = await service.preview(Number.isSafeInteger(limit) && limit > 0 ? limit : 1000);
  console.log(JSON.stringify({ mode: "READ_ONLY_PREVIEW", ...report }, null, 2));
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error("[snapshot-diagnostic] Falló el diagnóstico:", error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
