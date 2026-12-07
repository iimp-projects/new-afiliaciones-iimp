import type { Prisma } from "@prisma/client";

export type ObligationConcept = "INSCRIPCION" | "CUOTA";
export type ReservationKind = "GATEWAY_ORDER" | "MANUAL_VOUCHER" | "MANUAL_PAYMENT";
export type ReservationOwnerType = "PAYMENT" | "VOUCHER_REQUEST";

export type FinancialObligation = { concept: ObligationConcept; year: number; currency: string };

export type ReservationTx = Prisma.TransactionClient;

export type ReserveInput = {
  documentType: string;
  documentNumber: string;
  personId?: number | null;
  obligations: FinancialObligation[];
  kind: ReservationKind;
  ownerType: ReservationOwnerType;
  ownerRef: string;
  expiresAt?: Date | null;
};

export type ReserveResult = { ok: boolean; conflicts: FinancialObligation[] };

export interface IFinancialReservationStore {
  reserve(input: ReserveInput, tx?: ReservationTx): Promise<ReserveResult>;
  /** Libera solo reservas ACTIVE (nunca UNCERTAIN). Operación terminal y certera. */
  release(ownerType: ReservationOwnerType, ownerRef: string, tx?: ReservationTx): Promise<void>;
  /** Marca UNCERTAIN: conserva la protección ante resultado incierto. */
  markUncertain(ownerType: ReservationOwnerType, ownerRef: string, tx?: ReservationTx): Promise<void>;
  markConfirmed(ownerType: ReservationOwnerType, ownerRef: string, tx?: ReservationTx): Promise<void>;
  /** Reservas de pasarela ACTIVE candidatas a recuperación (ownerRef = paymentId). */
  listActiveGatewayOwnerRefs(limit: number): Promise<string[]>;
}
