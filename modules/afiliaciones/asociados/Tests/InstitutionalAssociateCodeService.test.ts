import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import {
  InstitutionalAssociateCodeService,
  getInstitutionalCollisionPolicy,
  isSieAssociateWriteEnabled,
} from "../Services/InstitutionalAssociateCodeService";

const actor = { userId: 1, permissions: new Set(["update:associates"]) };
const input = {
  personId: 7,
  incorporationKey: "APPLICATION:42",
  sourceType: "A",
  actor,
  correlationId: "test-run",
};

function tx(overrides: Record<string, unknown> = {}) {
  return {
    sieAssociateRecord: {
      findUnique: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockResolvedValue({ id: 10, externalCode: "00101" }),
      count: vi.fn().mockResolvedValue(0),
    },
    person: { findUnique: vi.fn().mockResolvedValue({ id: 7, deletedAt: null }) },
    membershipApplication: { findUnique: vi.fn() },
    membershipCategory: {
      findUnique: vi.fn().mockResolvedValue({ id: 1, code: "A", name: "Activo", isActive: true }),
    },
    institutionalCodeSequence: {
      findUnique: vi.fn().mockResolvedValue({
        id: 3,
        lastValue: 100,
        paddingLength: 5,
        enabled: true,
        initializedAt: new Date("2026-12-01T00:00:00.000Z"),
      }),
    },
    $queryRaw: vi.fn().mockResolvedValue([{ last_value: 101 }]),
    auditLog: { create: vi.fn() },
    ...overrides,
  };
}

function dbWith(transactionClient: ReturnType<typeof tx>) {
  return { $transaction: vi.fn((callback: (client: typeof transactionClient) => unknown) => callback(transactionClient)) } as unknown as PrismaClient;
}

beforeEach(() => {
  process.env.INSTITUTIONAL_ASSOCIATE_CODE_GENERATION_ENABLED = "true";
  process.env.ASSOCIATE_INTERNAL_CODE_GENERATION_ENABLED = "false";
});

afterEach(() => {
  delete process.env.INSTITUTIONAL_ASSOCIATE_CODE_GENERATION_ENABLED;
  delete process.env.ASSOCIATE_INTERNAL_CODE_GENERATION_ENABLED;
  delete process.env.ASSOCIATES_WRITES_ENABLED;
  delete process.env.INSTITUTIONAL_CODE_COLLISION_POLICY;
});

async function expectCode(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toMatchObject({ code });
}

describe("InstitutionalAssociateCodeService", () => {
  it("se bloquea cuando el flag institucional está deshabilitado", async () => {
    process.env.INSTITUTIONAL_ASSOCIATE_CODE_GENERATION_ENABLED = "false";
    await expectCode(new InstitutionalAssociateCodeService(dbWith(tx())).generate(input), "GENERATION_DISABLED");
  });

  it("se bloquea si la generación alfanumérica interna sigue activa", async () => {
    process.env.ASSOCIATE_INTERNAL_CODE_GENERATION_ENABLED = "true";
    await expectCode(new InstitutionalAssociateCodeService(dbWith(tx())).generate(input), "INTERNAL_GENERATION_ENABLED");
  });

  it("exige permisos", async () => {
    await expect(
      new InstitutionalAssociateCodeService(dbWith(tx())).generate({ ...input, actor: { userId: 1, permissions: new Set() } }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("es idempotente por incorporationKey y no incrementa la secuencia", async () => {
    const client = tx({
      sieAssociateRecord: {
        findUnique: vi.fn().mockResolvedValue({ id: 5, externalCode: "00100", personId: 7, sequenceId: 3 }),
        create: vi.fn(),
        count: vi.fn(),
      },
    });
    const result = await new InstitutionalAssociateCodeService(dbWith(client)).generate(input);
    expect(result).toMatchObject({ code: "00100", created: false, recordId: 5 });
    expect(client.institutionalCodeSequence.findUnique).not.toHaveBeenCalled();
    expect(client.$queryRaw).not.toHaveBeenCalled();
  });

  it("rechaza una clave de incorporación de otra persona", async () => {
    const client = tx({
      sieAssociateRecord: {
        findUnique: vi.fn().mockResolvedValue({ id: 5, externalCode: "00100", personId: 99, sequenceId: 3 }),
        create: vi.fn(),
        count: vi.fn(),
      },
    });
    await expectCode(new InstitutionalAssociateCodeService(dbWith(client)).generate(input), "INCORPORATION_KEY_CONFLICT");
  });

  it("no genera si la secuencia no está inicializada", async () => {
    const client = tx({
      institutionalCodeSequence: {
        findUnique: vi.fn().mockResolvedValue({ id: 3, lastValue: 100, paddingLength: 5, enabled: true, initializedAt: null }),
      },
    });
    await expectCode(new InstitutionalAssociateCodeService(dbWith(client)).generate(input), "SEQUENCE_NOT_INITIALIZED");
  });

  it("no genera si la secuencia está deshabilitada", async () => {
    const client = tx({
      institutionalCodeSequence: {
        findUnique: vi.fn().mockResolvedValue({ id: 3, lastValue: 100, paddingLength: 5, enabled: false, initializedAt: new Date() }),
      },
    });
    await expectCode(new InstitutionalAssociateCodeService(dbWith(client)).generate(input), "SEQUENCE_DISABLED");
  });

  it("bloquea al alcanzar 99999 sin reiniciar", async () => {
    const client = tx({
      institutionalCodeSequence: {
        findUnique: vi.fn().mockResolvedValue({ id: 3, lastValue: 99999, paddingLength: 5, enabled: true, initializedAt: new Date() }),
      },
    });
    await expectCode(new InstitutionalAssociateCodeService(dbWith(client)).generate(input), "SEQUENCE_EXHAUSTED");
    expect(client.$queryRaw).not.toHaveBeenCalled();
  });

  it("bloquea si la incorporación no está completada", async () => {
    const client = tx({
      membershipApplication: { findUnique: vi.fn().mockResolvedValue({ id: 42, personId: 7, status: "PENDING", deletedAt: null }) },
    });
    await expectCode(
      new InstitutionalAssociateCodeService(dbWith(client)).generate({ ...input, applicationId: 42 }),
      "APPLICATION_NOT_ELIGIBLE",
    );
  });

  it("bloquea si la persona tiene conflictos", async () => {
    const client = tx({
      sieAssociateRecord: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn(),
        count: vi.fn().mockResolvedValue(1),
      },
    });
    await expectCode(new InstitutionalAssociateCodeService(dbWith(client)).generate(input), "PERSON_CONFLICT");
  });

  it("bloquea si la categoría no existe", async () => {
    const client = tx({ membershipCategory: { findUnique: vi.fn().mockResolvedValue(null) } });
    await expectCode(new InstitutionalAssociateCodeService(dbWith(client)).generate(input), "CATEGORY_NOT_FOUND");
  });

  it("genera, persiste con origen AFILIACIONES_GENERATED y audita", async () => {
    const client = tx();
    const result = await new InstitutionalAssociateCodeService(dbWith(client)).generate(input);
    expect(result).toMatchObject({ code: "00101", created: true, sequenceId: 3, recordId: 10 });
    expect(client.sieAssociateRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          provider: "AFILIACIONES",
          externalCode: "00101",
          origin: "AFILIACIONES_GENERATED",
          incorporationKey: "APPLICATION:42",
          personId: 7,
          linkStatus: "LINKED",
          sequenceId: 3,
        }),
      }),
    );
    expect(client.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: "INSTITUTIONAL_CODE_ASSIGNED", entityId: "00101" }),
      }),
    );
  });

  it("devuelve el código histórico existente sin consumir correlativo", async () => {
    const client = tx({
      sieAssociateRecord: {
        findUnique: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([{ id: 5, externalCode: "00100", linkStatus: "LINKED", sequenceId: 3 }]),
        create: vi.fn(),
        count: vi.fn().mockResolvedValue(0),
      },
    });
    const result = await new InstitutionalAssociateCodeService(dbWith(client)).generate(input);
    expect(result).toMatchObject({ code: "00100", created: false, reason: "EXISTING_HISTORICAL_CODE" });
    expect(client.institutionalCodeSequence.findUnique).not.toHaveBeenCalled();
  });

  it("permite reingreso autorizado con un código histórico", async () => {
    const client = tx({
      sieAssociateRecord: {
        findUnique: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([{ id: 5, externalCode: "00100", linkStatus: "LINKED", sequenceId: 3 }]),
        create: vi.fn().mockResolvedValue({ id: 10, externalCode: "00101" }),
        count: vi.fn().mockResolvedValue(0),
      },
      membershipApplication: {
        findUnique: vi.fn().mockResolvedValue({ id: 42, personId: 7, status: "COMPLETED", deletedAt: null }),
      },
      membershipValidation: { findFirst: vi.fn().mockResolvedValue({ id: 9 }) },
    });
    const result = await new InstitutionalAssociateCodeService(dbWith(client)).generate({
      ...input,
      applicationId: 42,
      incorporationType: "REINGRESO",
      authorizationReference: "COMMITTEE:9",
    });
    expect(result).toMatchObject({ code: "00101", created: true });
  });

  it("rechaza una referencia de reingreso arbitraria", async () => {
    const client = tx({
      sieAssociateRecord: {
        findUnique: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([{ id: 5, externalCode: "00100", linkStatus: "LINKED", sequenceId: 3 }]),
        create: vi.fn(),
        count: vi.fn().mockResolvedValue(0),
      },
      membershipApplication: {
        findUnique: vi.fn().mockResolvedValue({ id: 42, personId: 7, status: "COMPLETED", deletedAt: null }),
      },
      membershipValidation: { findFirst: vi.fn().mockResolvedValue(null) },
    });
    await expectCode(
      new InstitutionalAssociateCodeService(dbWith(client)).generate({
        ...input,
        applicationId: 42,
        incorporationType: "REINGRESO",
        authorizationReference: "COMMITTEE:9",
      }),
      "INVALID_AUTHORIZATION_REFERENCE",
    );
  });

  it("bloquea múltiples códigos históricos", async () => {
    const client = tx({
      sieAssociateRecord: {
        findUnique: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([
          { id: 5, externalCode: "00100", linkStatus: "LINKED", sequenceId: 3 },
          { id: 6, externalCode: "00200", linkStatus: "LINKED", sequenceId: 3 },
        ]),
        create: vi.fn(),
        count: vi.fn().mockResolvedValue(0),
      },
    });
    await expectCode(new InstitutionalAssociateCodeService(dbWith(client)).generate(input), "MULTIPLE_HISTORICAL_CODES");
  });

  it("bloquea un código especial sin código vigente", async () => {
    const client = tx({
      sieAssociateRecord: {
        findUnique: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([{ id: 5, externalCode: "99990004", linkStatus: "LINKED", sequenceId: null }]),
        create: vi.fn(),
        count: vi.fn().mockResolvedValue(0),
      },
    });
    await expectCode(new InstitutionalAssociateCodeService(dbWith(client)).generate(input), "UNRESOLVED_INCORPORATION");
  });

  it("devuelve el código existente de una integración SIE sincronizada", async () => {
    const client = tx({
      membershipApplication: {
        findUnique: vi.fn().mockResolvedValue({
          id: 42,
          personId: 7,
          status: "COMPLETED",
          deletedAt: null,
          associateIntegration: { status: "SYNCED", externalAssociateCode: 452 },
        }),
      },
    });
    const result = await new InstitutionalAssociateCodeService(dbWith(client)).generate({ ...input, applicationId: 42 });
    expect(result).toMatchObject({ code: "00101", created: true });
    expect(client.sieAssociateRecord.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ provider: "AFILIACIONES", externalCode: "00101", origin: "AFILIACIONES_GENERATED" }),
    }));
  });

  it("acepta un actor técnico con origen auditable", async () => {
    const client = tx();
    const result = await new InstitutionalAssociateCodeService(dbWith(client)).generate({
      ...input,
      actor: { system: true, source: "APPLICATION_STATUS_CALCULATOR" },
    });
    expect(result.created).toBe(true);
    expect(client.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: null,
          newValues: expect.objectContaining({ actorType: "SYSTEM", sourceEvent: "APPLICATION_STATUS_CALCULATOR" }),
        }),
      }),
    );
  });

  it("permite generar el c��digo local aunque las escrituras SIE sigan habilitadas", async () => {
    process.env.ASSOCIATES_WRITES_ENABLED = "true";
    const result = await new InstitutionalAssociateCodeService(dbWith(tx())).generate(input);
    expect(result).toMatchObject({ code: "00101", created: true });
  });

  it("usa política BLOCK por defecto y permite ALERT_AND_SKIP", () => {
    expect(getInstitutionalCollisionPolicy({} as unknown as NodeJS.ProcessEnv)).toBe("BLOCK");
    expect(getInstitutionalCollisionPolicy({ INSTITUTIONAL_CODE_COLLISION_POLICY: "ALERT_AND_SKIP" } as unknown as NodeJS.ProcessEnv)).toBe("ALERT_AND_SKIP");
    expect(isSieAssociateWriteEnabled({} as unknown as NodeJS.ProcessEnv)).toBe(false);
  });
});

