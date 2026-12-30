import { describe, expect, it, vi } from "vitest";
import { PrismaQuotaAdminRepository } from "../Repositories/PrismaQuotaAdminRepository";

function setup() {
  const db = {
    associateQuota: {
      count: vi.fn().mockResolvedValue(0),
      findMany: vi.fn().mockResolvedValue([]),
    },
    sieAssociateRecord: { findMany: vi.fn().mockResolvedValue([]) },
    membershipCategory: { findMany: vi.fn().mockResolvedValue([]) },
    manualPaymentCoverage: { findMany: vi.fn().mockResolvedValue([]) },
    payment: { findMany: vi.fn().mockResolvedValue([]) },
  };
  return { repository: new PrismaQuotaAdminRepository(db as never), db };
}

describe("PrismaQuotaAdminRepository.listHistory búsqueda por nombre completo", () => {
  it("divide la búsqueda en tokens para encontrar nombres compuestos entre nombres y apellidos", async () => {
    const { repository, db } = setup();

    await repository.listHistory({ search: "JUAN CARLOS QUINTO PALACIOS", page: 1, pageSize: 10 });

    const where = db.associateQuota.count.mock.calls[0][0].where;
    expect(where.AND).toHaveLength(4);
    expect(JSON.stringify(where.AND)).toContain("JUAN");
    expect(JSON.stringify(where.AND)).toContain("CARLOS");
    expect(JSON.stringify(where.AND)).toContain("QUINTO");
    expect(JSON.stringify(where.AND)).toContain("PALACIOS");
  });
});
