import { describe, expect, it, vi } from "vitest";
import { AssociateIntegrationRepository } from "../Repositories/AssociateIntegrationRepository";

function setup() {
  const db = {
    associateIntegration: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
  };
  return { repository: new AssociateIntegrationRepository(db as never), db };
}

describe("AssociateIntegrationRepository.listAdmin búsqueda por nombre completo", () => {
  it("divide la búsqueda en tokens sobre nombres y apellidos", async () => {
    const { repository, db } = setup();

    await repository.listAdmin({ search: "JUAN CARLOS QUINTO PALACIOS", page: 1, pageSize: 10 });

    const where = db.associateIntegration.findMany.mock.calls[0][0].where;
    expect(where.AND).toHaveLength(4);
    const serialized = JSON.stringify(where.AND);
    for (const token of ["JUAN", "CARLOS", "QUINTO", "PALACIOS"]) expect(serialized).toContain(token);
  });
});
