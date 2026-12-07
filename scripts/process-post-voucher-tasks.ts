/**
 * SIE-ASOCIADOS-FINAL-VALIDATION-14 — worker de tareas locales post-voucher.
 *
 * Procesa tareas pendientes de PAGO_MANUAL confirmado (cobertura financiera,
 * vigencia, carnet y notificaciones) sin reenviar POST /asociados. Idempotente.
 *
 *   POST_VOUCHER_LIMIT=100 npx tsx scripts/process-post-voucher-tasks.ts
 */
import "dotenv/config";
import { ManualPostVoucherTaskService } from "../modules/afiliaciones/payments/Services/ManualPostVoucherTaskService";

async function main(): Promise<void> {
  const limit = Number(process.env.POST_VOUCHER_LIMIT ?? "100");
  const result = await new ManualPostVoucherTaskService().processPending(Number.isSafeInteger(limit) && limit > 0 ? limit : 100);
  console.log(JSON.stringify({ event: "MANUAL_POST_VOUCHER_TASKS", ...result }));
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error("[post-voucher-tasks] Falló:", error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
