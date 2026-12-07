import { PaymentStatus, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { FinancialObligationReservationService, type ReservationPort } from "./FinancialObligationReservationService";

export type ReservationRecoveryResult = { processed: number; confirmed: number; released: number; kept: number };

/**
 * Recuperación conservadora de reservas de pasarela ACTIVE.
 *
 * Reglas (no liberar por antigüedad):
 *  - PAID      → CONFIRMED (protege hasta que SIE facture; nunca se re-cobra).
 *  - FAILED    → RELEASED (rechazo definitivo: certeza de que no hubo cobro).
 *  - PENDING/PROCESSING/desconocido/no existe → se mantiene bloqueado (incertidumbre).
 *
 * Idempotente: solo opera sobre ACTIVE; una segunda ejecución no repite transiciones.
 */
export class FinancialReservationRecoveryService {
  constructor(
    private readonly reservations: ReservationPort = new FinancialObligationReservationService(),
    private readonly db: PrismaClient = prisma,
  ) {}

  async recover(limit = 200): Promise<ReservationRecoveryResult> {
    const refs = await this.reservations.listActiveGatewayOwnerRefs(limit);
    let confirmed = 0;
    let released = 0;
    let kept = 0;
    for (const ref of refs) {
      const id = Number(ref);
      if (!Number.isSafeInteger(id) || id < 1) { kept += 1; continue; }
      const payment = await this.db.payment.findUnique({ where: { id }, select: { id: true, status: true } });
      if (!payment) { kept += 1; continue; }
      if (payment.status === PaymentStatus.PAID) {
        await this.reservations.markConfirmed("PAYMENT", ref);
        confirmed += 1;
      } else if (payment.status === PaymentStatus.FAILED) {
        await this.reservations.release("PAYMENT", ref);
        released += 1;
      } else {
        kept += 1;
      }
    }
    return { processed: refs.length, confirmed, released, kept };
  }
}
