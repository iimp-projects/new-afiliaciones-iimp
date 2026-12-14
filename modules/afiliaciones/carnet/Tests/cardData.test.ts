import { describe, expect, it, vi } from "vitest";
import { Prisma, PrismaClient } from "@prisma/client";
import {
  issueCard,
  newVerificationToken,
  regenerateCard,
  resolveCardData,
  revokeCard,
  CardError,
} from "../Services/cardData";

type PersonRow = {
  firstName: string;
  paternalLastName: string;
  maternalLastName: string | null;
  associateCode?: string | null;
  user: { image: string | null } | null;
  applications: Array<{
    status: string;
    affiliateType: "ACTIVE" | "STUDENT";
    documents: Array<{ mimeType: string; category: string | null; fileName: string | null; fileUrl: string }>;
    associateIntegration: { status: string; externalAssociateCode: number | null } | null;
  }>;
  sieAssociateRecords: Array<{
    externalCode: string;
    category: { mappedAffiliateType: "ACTIVE" | "STUDENT" | null; name: string } | null;
  }>;
};

function buildDb(overrides: { person?: PersonRow | null; card?: unknown; pendingQuotas?: number } = {}) {
  const db = {
    person: { findUnique: vi.fn().mockResolvedValue(overrides.person ?? null) },
    associateQuota: { count: vi.fn().mockResolvedValue(overrides.pendingQuotas ?? 0) },
    associateCard: {
      findUnique: vi.fn().mockResolvedValue(overrides.card ?? null),
      create: vi.fn(),
      update: vi.fn(),
    },
  };
  return db as unknown as PrismaClient;
}

describe("resolveCardData (regla simplificada temporal)", () => {
  const activeCompleted = { status: "COMPLETED", affiliateType: "ACTIVE" as const, documents: [], associateIntegration: null };
  const studentCompleted = { status: "COMPLETED", affiliateType: "STUDENT" as const, documents: [], associateIntegration: null };

  it("Activo + COMPLETED no usa el código interno como código oficial", async () => {
    const person: PersonRow = {
      firstName: "María", paternalLastName: "Pérez", maternalLastName: "López",
      associateCode: "A-00041",
      user: { image: null },
      applications: [activeCompleted],
      sieAssociateRecords: [],
    };
    const result = await resolveCardData(1, buildDb({ person }));
    expect(result.eligible).toBe(true);
    expect(result.category).toBe("Asociado Activo");
    expect(result.code).toBeNull();
    expect(result.notFound).toBe(false);
  });

  it("Estudiante + COMPLETED no usa el código interno como código oficial", async () => {
    const person: PersonRow = {
      firstName: "Juan", paternalLastName: "García", maternalLastName: null,
      associateCode: "A-00042",
      user: { image: null },
      applications: [studentCompleted],
      sieAssociateRecords: [],
    };
    const result = await resolveCardData(1, buildDb({ person }));
    expect(result.eligible).toBe(true);
    expect(result.category).toBe("Asociado Estudiante");
    expect(result.code).toBeNull();
  });

  it("prioriza el código institucional sobre el código interno", async () => {
    const person: PersonRow = {
      firstName: "María", paternalLastName: "Pérez", maternalLastName: "López",
      associateCode: "A-00041",
      user: { image: null },
      applications: [activeCompleted],
      sieAssociateRecords: [{ externalCode: "00452", category: { mappedAffiliateType: "ACTIVE", name: "Activo" } }],
    };
    const result = await resolveCardData(1, buildDb({ person }));
    expect(result.code).toBe("00452");
  });

  it("sin código persistido ni SIE → queda pendiente de sincronización", async () => {
    const person: PersonRow = {
      firstName: "Ana", paternalLastName: "Ríos", maternalLastName: null,
      associateCode: null,
      user: { image: null },
      applications: [activeCompleted],
      sieAssociateRecords: [],
    };
    const result = await resolveCardData(1, buildDb({ person }));
    expect(result.eligible).toBe(true);
    expect(result.code).toBeNull();
  });

  it("asociado histórico SIE con categoría Activo → elegible aunque no tenga postulación", async () => {
    const person: PersonRow = {
      firstName: "Jose", paternalLastName: "Briceno", maternalLastName: null,
      user: { image: null },
      applications: [],
      sieAssociateRecords: [{ externalCode: "00212", category: { mappedAffiliateType: "ACTIVE", name: "Activo" } }],
    };
    const result = await resolveCardData(1, buildDb({ person }));
    expect(result.eligible).toBe(true);
    expect(result.category).toBe("Asociado Activo");
    expect(result.code).toBe("00212");
    expect(result.source).toBe("MIGRATED");
  });

  it("asociado histórico SIE con 3 cuotas pendientes queda restringido", async () => {
    const person: PersonRow = {
      firstName: "Jose", paternalLastName: "Briceno", maternalLastName: null,
      user: { image: null },
      applications: [],
      sieAssociateRecords: [{ externalCode: "00212", category: { mappedAffiliateType: "ACTIVE", name: "Activo" } }],
    };
    const result = await resolveCardData(1, buildDb({ person, pendingQuotas: 3 }));
    expect(result.eligible).toBe(false);
    expect(result.reason).toMatch(/cuotas pendientes/);
  });

  it("Activo + PENDING → no elegible", async () => {
    const person: PersonRow = {
      firstName: "Ana", paternalLastName: "Ruiz", maternalLastName: null,
      user: { image: null },
      applications: [{ status: "PENDING", affiliateType: "ACTIVE", documents: [], associateIntegration: null }],
      sieAssociateRecords: [],
    };
    const result = await resolveCardData(1, buildDb({ person }));
    expect(result.eligible).toBe(false);
  });

  it("Estudiante + OBSERVED → no elegible", async () => {
    const person: PersonRow = {
      firstName: "Luis", paternalLastName: "Torres", maternalLastName: null,
      user: { image: null },
      applications: [{ status: "OBSERVED", affiliateType: "STUDENT", documents: [], associateIntegration: null }],
      sieAssociateRecords: [],
    };
    const result = await resolveCardData(1, buildDb({ person }));
    expect(result.eligible).toBe(false);
  });

  it("sin postulación COMPLETED → no elegible (aunque tenga categoría SIE especial)", async () => {
    const person: PersonRow = {
      firstName: "Rosa", paternalLastName: "Soto", maternalLastName: null,
      user: { image: null },
      applications: [],
      sieAssociateRecords: [{ externalCode: "888", category: { mappedAffiliateType: null, name: "Vitalicio" } }],
    };
    const result = await resolveCardData(1, buildDb({ person }));
    expect(result.eligible).toBe(false);
  });

  it("Activo + COMPLETED conserva el código SIE cuando existe (display)", async () => {
    const person: PersonRow = {
      firstName: "María", paternalLastName: "Pérez", maternalLastName: "López",
      user: { image: null },
      applications: [{ status: "COMPLETED", affiliateType: "ACTIVE", documents: [], associateIntegration: { status: "SYNCED", externalAssociateCode: 12345 } }],
      sieAssociateRecords: [],
    };
    const result = await resolveCardData(1, buildDb({ person }));
    expect(result.eligible).toBe(true);
    expect(result.code).toBe("12345");
  });

  it("marca notFound si la persona no existe", async () => {
    const result = await resolveCardData(1, buildDb({ person: null }));
    expect(result.notFound).toBe(true);
    expect(result.eligible).toBe(false);
  });

  it("con 2 cuotas pendientes sigue elegible", async () => {
    const person: PersonRow = {
      firstName: "María", paternalLastName: "Pérez", maternalLastName: null,
      user: { image: null },
      applications: [activeCompleted],
      sieAssociateRecords: [],
    };
    const result = await resolveCardData(1, buildDb({ person, pendingQuotas: 2 }));
    expect(result.eligible).toBe(true);
    expect(result.pendingQuotaCount).toBe(2);
  });

  it("con 3 cuotas pendientes queda restringido (no elegible)", async () => {
    const person: PersonRow = {
      firstName: "María", paternalLastName: "Pérez", maternalLastName: null,
      user: { image: null },
      applications: [activeCompleted],
      sieAssociateRecords: [],
    };
    const result = await resolveCardData(1, buildDb({ person, pendingQuotas: 3 }));
    expect(result.eligible).toBe(false);
    expect(result.pendingQuotaCount).toBe(3);
    expect(result.reason).toMatch(/cuotas pendientes/);
  });

  it("cuenta solo cuotas CUOTA pendientes no futuras de la última sync", async () => {
    const person: PersonRow = {
      firstName: "María", paternalLastName: "Pérez", maternalLastName: null,
      user: { image: null },
      applications: [activeCompleted],
      sieAssociateRecords: [],
    };
    const db = buildDb({ person });
    await resolveCardData(1, db);
    const count = (db as unknown as { associateQuota: { count: ReturnType<typeof vi.fn> } }).associateQuota.count;
    expect(count).toHaveBeenCalledWith({
      where: {
        personId: 1,
        concept: "CUOTA",
        accountingStatus: "PENDIENTE",
        year: { lte: expect.any(Number) },
        isPresentInLastSuccessfulSync: true,
        financialStatus: { not: "DESCONOCIDA" },
        NOT: { financialDataQuality: { path: ["saldoConsistente"], equals: false } },
      },
    });
  });

  it("no crea registros (solo lectura)", async () => {
    const db = buildDb({
      person: {
        firstName: "X", paternalLastName: "Y", maternalLastName: null,
        user: { image: null }, applications: [], sieAssociateRecords: [],
      },
    });
    await resolveCardData(1, db);
    expect((db as unknown as { associateCard: { create: ReturnType<typeof vi.fn> } }).associateCard.create).not.toHaveBeenCalled();
  });
});

describe("issueCard", () => {
  it("crea y devuelve un token estable", async () => {
    const db = buildDb();
    const create = vi.fn().mockResolvedValue({ verificationToken: "tok1", status: "ISSUED" });
    (db as unknown as { associateCard: { create: typeof create } }).associateCard.create = create;
    const first = await issueCard(1, db);
    expect(first.verificationToken).toBe("tok1");
    expect(first.created).toBe(true);
    expect(create).toHaveBeenCalledTimes(1);

    // Segunda llamada: ya existe ISSUED, no crea de nuevo.
    (db as unknown as { associateCard: { findUnique: typeof vi.fn } }).associateCard.findUnique = vi
      .fn()
      .mockResolvedValue({ verificationToken: "tok1", status: "ISSUED" });
    const second = await issueCard(1, db);
    expect(second.verificationToken).toBe("tok1");
    expect(second.created).toBe(false);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("maneja la carrera P2002 devolviendo el registro existente", async () => {
    const db = buildDb();
    const create = vi.fn().mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("unique", { code: "P2002", clientVersion: "6" }),
    );
    (db as unknown as { associateCard: { create: typeof create } }).associateCard.create = create;
    (db as unknown as { associateCard: { findUnique: typeof vi.fn } }).associateCard.findUnique = vi
      .fn()
      .mockResolvedValue({ verificationToken: "raced", status: "ISSUED" });
    const result = await issueCard(1, db);
    expect(result.verificationToken).toBe("raced");
    expect(result.created).toBe(false);
  });

  it("no reactiva una credencial revocada", async () => {
    const db = buildDb({ card: { verificationToken: "old", status: "REVOKED" } });
    await expect(issueCard(1, db)).rejects.toBeInstanceOf(CardError);
  });
});

describe("revokeCard / regenerateCard", () => {
  it("revoca y registra motivo", async () => {
    const db = buildDb({ card: { verificationToken: "tok", status: "ISSUED" } });
    const update = vi.fn().mockResolvedValue({});
    (db as unknown as { associateCard: { update: typeof update } }).associateCard.update = update;
    await revokeCard(1, "motivo", db);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "REVOKED", revokedReason: "motivo" }) }),
    );
  });

  it("regenera con un token nuevo (el anterior deja de existir)", async () => {
    const db = buildDb({ card: { verificationToken: "old", status: "REVOKED" } });
    const update = vi.fn().mockResolvedValue({});
    (db as unknown as { associateCard: { update: typeof update } }).associateCard.update = update;
    const result = await regenerateCard(1, db);
    expect(result.status).toBe("ISSUED");
    expect(result.verificationToken).not.toBe("old");
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "ISSUED", revokedAt: null }) }),
    );
  });
});

describe("newVerificationToken", () => {
  it("genera un token aleatorio URL-safe de entropía suficiente", () => {
    const token = newVerificationToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    expect(newVerificationToken()).not.toBe(token);
  });
});
