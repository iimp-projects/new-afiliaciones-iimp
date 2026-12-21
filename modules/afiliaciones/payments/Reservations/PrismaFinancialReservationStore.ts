import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { sha256 } from "@/modules/afiliaciones/quotas/Services/QuotaIdentityResolver";
import type { FinancialObligation, IFinancialReservationStore, ReservationOwnerType, ReservationTx, ReserveInput, ReserveResult } from "./FinancialObligationReservation";

type Client = PrismaClient | ReservationTx;

class ConflictSentinel extends Error {
  constructor(readonly conflicts: FinancialObligation[]) { super("RESERVATION_CONFLICT"); }
}

export class PrismaFinancialReservationStore implements IFinancialReservationStore {
  constructor(private readonly db: PrismaClient = prisma) {}

  async reserve(input: ReserveInput, tx?: ReservationTx): Promise<ReserveResult> {
    if (tx) return this.reserveWith(tx, input);
    try {
      return await this.db.$transaction(async (inner) => {
        const result = await this.reserveWith(inner, input);
        if (!result.ok) throw new ConflictSentinel(result.conflicts);
        return result;
      });
    } catch (error) {
      if (error instanceof ConflictSentinel) return { ok: false, conflicts: error.conflicts };
      throw error;
    }
  }

  private async reserveWith(client: Client, input: ReserveInput): Promise<ReserveResult> {
    const documentNumberHash = this.documentHash(input.documentType, input.documentNumber);
    const conflicts: FinancialObligation[] = [];
    for (const obligation of input.obligations) {
      const key = `${documentNumberHash}|${obligation.concept}|${obligation.year}|${obligation.currency}`;
      const rows = await client.$queryRawUnsafe<Array<{ id: number }>>(
        `INSERT INTO "financial_obligation_reservations"
           ("obligation_key","document_type","document_number_hash","person_id","concept","year","currency","kind","status","owner_type","owner_ref","expires_at","updated_at")
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'ACTIVE',$9,$10,$11, now())
         ON CONFLICT ("obligation_key") DO UPDATE SET
           "kind" = EXCLUDED."kind",
           "status" = 'ACTIVE',
           "owner_type" = EXCLUDED."owner_type",
           "owner_ref" = EXCLUDED."owner_ref",
           "person_id" = EXCLUDED."person_id",
           "expires_at" = EXCLUDED."expires_at",
           "updated_at" = now()
         WHERE "financial_obligation_reservations"."status" IN ('RELEASED','EXPIRED')
         RETURNING "id"`,
        key,
        input.documentType,
        documentNumberHash,
        input.personId ?? null,
        obligation.concept,
        obligation.year,
        obligation.currency,
        input.kind,
        input.ownerType,
        input.ownerRef,
        input.expiresAt ?? null,
      );
      if (rows.length === 0) conflicts.push(obligation);
    }
    return { ok: conflicts.length === 0, conflicts };
  }

  async release(ownerType: ReservationOwnerType, ownerRef: string, tx?: ReservationTx): Promise<void> {
    await this.client(tx).financialObligationReservation.updateMany({
      where: { ownerType, ownerRef, status: "ACTIVE" },
      data: { status: "RELEASED" },
    });
  }

  async markUncertain(ownerType: ReservationOwnerType, ownerRef: string, tx?: ReservationTx): Promise<void> {
    await this.client(tx).financialObligationReservation.updateMany({
      where: { ownerType, ownerRef, status: "ACTIVE" },
      data: { status: "UNCERTAIN" },
    });
  }

  async markConfirmed(ownerType: ReservationOwnerType, ownerRef: string, tx?: ReservationTx): Promise<void> {
    await this.client(tx).financialObligationReservation.updateMany({
      where: { ownerType, ownerRef, status: { in: ["ACTIVE", "UNCERTAIN"] } },
      data: { status: "CONFIRMED" },
    });
  }

  async listActiveGatewayOwnerRefs(limit: number): Promise<string[]> {
    const rows = await this.db.financialObligationReservation.findMany({
      where: { kind: "GATEWAY_ORDER", status: "ACTIVE" },
      orderBy: { createdAt: "asc" },
      take: Math.max(1, Math.min(limit, 1000)),
      select: { ownerRef: true },
      distinct: ["ownerRef"],
    });
    return rows.map((row) => row.ownerRef);
  }

  private documentHash(documentType: string, documentNumber: string): string {
    return sha256(`${documentType.trim().toUpperCase()}|${documentNumber.trim().toUpperCase()}`);
  }

  private client(tx?: ReservationTx): Client { return tx ?? this.db; }
}
