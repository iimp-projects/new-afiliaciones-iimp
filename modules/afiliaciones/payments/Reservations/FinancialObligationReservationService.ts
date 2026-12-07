import { PrismaFinancialReservationStore } from "./PrismaFinancialReservationStore";
import type { IFinancialReservationStore, ReservationOwnerType, ReservationTx, ReserveInput, ReserveResult } from "./FinancialObligationReservation";

export type ReservationPort = {
  reserve(input: ReserveInput, tx?: ReservationTx): Promise<ReserveResult>;
  release(ownerType: ReservationOwnerType, ownerRef: string, tx?: ReservationTx): Promise<void>;
  markUncertain(ownerType: ReservationOwnerType, ownerRef: string, tx?: ReservationTx): Promise<void>;
  markConfirmed(ownerType: ReservationOwnerType, ownerRef: string, tx?: ReservationTx): Promise<void>;
  listActiveGatewayOwnerRefs(limit: number): Promise<string[]>;
};

/** No se pudo verificar la disponibilidad de la obligación: se debe bloquear el cobro. */
export class ReservationUnavailableError extends Error {
  constructor(readonly cause: unknown) {
    super("No se pudo verificar la disponibilidad de la obligación financiera.");
    this.name = "ReservationUnavailableError";
  }
}

/**
 * Exclusión mutua de obligaciones financieras (pasarela ↔ voucher).
 *
 * - Los conflictos (obligación ya reservada) se devuelven como `ok:false` y el
 *   llamador debe bloquear la operación.
 * - Los errores de infraestructura (p. ej. tabla ausente) hacen fail-open y se
 *   registran: nunca se debe romper un cobro por un problema del mecanismo de
 *   reserva, pero tampoco se debe liberar una reserva incierta.
 * - En `NODE_ENV=test` es no-op para no acoplar pruebas unitarias a PostgreSQL.
 */
export class FinancialObligationReservationService implements ReservationPort {
  constructor(
    private readonly store: IFinancialReservationStore = new PrismaFinancialReservationStore(),
    private readonly enabled: () => boolean = () => process.env.NODE_ENV !== "test",
  ) {}

  async reserve(input: ReserveInput, tx?: ReservationTx): Promise<ReserveResult> {
    if (!this.enabled()) return { ok: true, conflicts: [] };
    try {
      return await this.store.reserve(input, tx);
    } catch (error) {
      // Fail-closed: si no se puede verificar la obligación, no se inicia un cobro.
      console.error("[FINANCIAL_RESERVATION] Reserva no verificable; se bloquea el cobro.", { errorName: error instanceof Error ? error.name : "unknown" });
      throw new ReservationUnavailableError(error);
    }
  }

  /** Consultado por el worker de recuperación: refs de reservas de pasarela ACTIVE. */
  async listActiveGatewayOwnerRefs(limit = 200): Promise<string[]> {
    if (!this.enabled()) return [];
    try { return await this.store.listActiveGatewayOwnerRefs(limit); }
    catch (error) { console.warn("[FINANCIAL_RESERVATION] listActiveGatewayOwnerRefs falló.", { errorName: error instanceof Error ? error.name : "unknown" }); return []; }
  }

  async release(ownerType: ReservationOwnerType, ownerRef: string, tx?: ReservationTx): Promise<void> {
    if (!this.enabled()) return;
    try { await this.store.release(ownerType, ownerRef, tx); }
    catch (error) { console.warn("[FINANCIAL_RESERVATION] release falló.", { errorName: error instanceof Error ? error.name : "unknown" }); }
  }

  async markUncertain(ownerType: ReservationOwnerType, ownerRef: string, tx?: ReservationTx): Promise<void> {
    if (!this.enabled()) return;
    try { await this.store.markUncertain(ownerType, ownerRef, tx); }
    catch (error) { console.warn("[FINANCIAL_RESERVATION] markUncertain falló.", { errorName: error instanceof Error ? error.name : "unknown" }); }
  }

  async markConfirmed(ownerType: ReservationOwnerType, ownerRef: string, tx?: ReservationTx): Promise<void> {
    if (!this.enabled()) return;
    try { await this.store.markConfirmed(ownerType, ownerRef, tx); }
    catch (error) { console.warn("[FINANCIAL_RESERVATION] markConfirmed falló.", { errorName: error instanceof Error ? error.name : "unknown" }); }
  }
}

export const financialObligationReservationService = new FinancialObligationReservationService();
