/**
 * SIE-ASOCIADOS-PAYMENT-HARDENING-03 — reconciliación periódica de vouchers.
 *
 * Recorre solicitudes de voucher en estado GENERATED y refleja EnVoucher → Facturado
 * (GET /asociados/estado). Es idempotente: no crea pagos ni comprobantes.
 * Reutilizable por un cron/worker el mismo proceso existente.
 *
 *   VOUCHER_RECONCILE_LIMIT=100 npx tsx scripts/process-voucher-reconciliation.ts
 */
import { ManualVoucherRequestService } from "../modules/afiliaciones/vouchers/Services/ManualVoucherRequestService";
import { FinancialReservationRecoveryService } from "../modules/afiliaciones/payments/Reservations/FinancialReservationRecoveryService";

async function main(): Promise<void> {
  const limit = Number(process.env.VOUCHER_RECONCILE_LIMIT ?? "100");
  const safeLimit = Number.isSafeInteger(limit) && limit > 0 ? limit : 100;
  const reconciliation = await new ManualVoucherRequestService().reconcilePending(safeLimit);
  const recovery = await new FinancialReservationRecoveryService().recover(safeLimit);
  console.log(JSON.stringify({ event: "VOUCHER_RECONCILIATION", reconciliation, reservationRecovery: recovery }));
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error("[voucher-reconciliation] Falló:", error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
