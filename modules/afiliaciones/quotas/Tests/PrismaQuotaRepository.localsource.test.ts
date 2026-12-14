import { describe, expect, it, vi } from "vitest";
import { PrismaQuotaRepository } from "../Repositories/PrismaQuotaRepository";

function setup() {
  const updateMany = vi.fn().mockResolvedValue({ count: 0 });
  const tx = {
    associateQuota: {
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn(),
      updateMany,
    },
    sieAssociateRecord: { findFirst: vi.fn().mockResolvedValue(null) },
    membershipCategory: { findFirst: vi.fn().mockResolvedValue(null) },
  };
  const db = {
    $transaction: vi.fn(async (fn: (client: unknown) => Promise<unknown>) => fn(tx)),
    associateQuota: {},
  };
  return { repository: new PrismaQuotaRepository(db as never), updateMany };
}

describe("PrismaQuotaRepository.applySuccessfulSync (proteccion de cuotas locales)", () => {
  it("nunca marca como ausentes las cuotas locales (provider AFILIACIONES) en una sync SIE", async () => {
    const { repository, updateMany } = setup();

    await repository.applySuccessfulSync({
      personId: 7,
      institutionalCode: null,
      quotas: [],
      syncedAt: new Date("2026-12-10T00:00:00Z"),
    });

    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { personId: 7, NOT: { provider: "AFILIACIONES" } },
      data: { isPresentInLastSuccessfulSync: false },
    }));
  });
});
