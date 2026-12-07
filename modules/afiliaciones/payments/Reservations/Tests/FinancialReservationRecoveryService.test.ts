import { describe, expect, it } from "vitest";
import { FinancialReservationRecoveryService } from "../FinancialReservationRecoveryService";

function makeHarness(statuses: Record<string, string>) {
  const calls: string[] = [];
  const reservations = {
    reserve: async () => ({ ok: true, conflicts: [] }),
    release: async (_ownerType: string, ref: string) => { calls.push(`release:${ref}`); },
    markUncertain: async () => undefined,
    markConfirmed: async (_ownerType: string, ref: string) => { calls.push(`confirm:${ref}`); },
    listActiveGatewayOwnerRefs: async () => Object.keys(statuses),
  };
  const db = {
    payment: {
      findUnique: async ({ where }: { where: { id: number } }) => statuses[String(where.id)] ? { id: where.id, status: statuses[String(where.id)] } : null,
    },
  };
  const service = new FinancialReservationRecoveryService(reservations as never, db as never);
  return { service, calls };
}

describe("FinancialReservationRecoveryService", () => {
  it("confirma PAID, libera FAILED y conserva PENDING/PROCESSING (nunca por antigüedad)", async () => {
    const { service, calls } = makeHarness({ "1": "PAID", "2": "FAILED", "3": "PENDING", "4": "PROCESSING", "5": "UNKNOWN_STATUS" });
    const result = await service.recover();
    expect(calls).toEqual(["confirm:1", "release:2"]);
    expect(result).toMatchObject({ processed: 5, confirmed: 1, released: 1, kept: 3 });
  });

  it("mantiene bloqueado cuando el pago no existe (sin certeza)", async () => {
    const calls: string[] = [];
    const reservations = { reserve: async () => ({ ok: true, conflicts: [] }), release: async () => { calls.push("release"); }, markUncertain: async () => undefined, markConfirmed: async () => { calls.push("confirm"); }, listActiveGatewayOwnerRefs: async () => ["9"] };
    const db = { payment: { findUnique: async () => null } };
    const result = await new FinancialReservationRecoveryService(reservations as never, db as never).recover();
    expect(calls).toEqual([]);
    expect(result).toMatchObject({ processed: 1, confirmed: 0, released: 0, kept: 1 });
  });
});
