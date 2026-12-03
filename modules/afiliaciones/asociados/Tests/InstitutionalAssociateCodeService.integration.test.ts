import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient, type Person } from "@prisma/client";
import { InstitutionalAssociateCodeService } from "../Services/InstitutionalAssociateCodeService";
import { resolveInstitutionalCode } from "../Services/asociadosQuery";

const testUrl = process.env.CODEGEN_TEST_DATABASE_URL ?? "";
const canRun = Boolean(testUrl) && /codegen_test|_test/i.test(testUrl);
const integration = canRun ? describe : describe.skip;

const actor = { userId: 999, permissions: new Set(["update:associates"]) };
const organizationCode = "001";

let prisma: PrismaClient;
let service: InstitutionalAssociateCodeService;
let person: Person;
let otherPerson: Person;
let sequenceId: number;

function key(prefix: string, index: number): string {
  return `TEST:${prefix}:${index}`;
}

async function resetSequence(lastValue = 100): Promise<void> {
  await prisma.sieAssociateRecord.deleteMany({ where: { provider: { in: ["AFILIACIONES", "SIE"] } } });
  await prisma.auditLog.deleteMany({ where: { action: { in: ["INSTITUTIONAL_CODE_ASSIGNED", "INSTITUTIONAL_CODE_COLLISION"] } } });
  await prisma.institutionalCodeSequence.update({
    where: { id: sequenceId },
    data: { lastValue, enabled: true, initializedAt: new Date(), paddingLength: 5 },
  });
}

async function currentSequence(): Promise<number> {
  const row = await prisma.institutionalCodeSequence.findUniqueOrThrow({ where: { id: sequenceId } });
  return row.lastValue;
}

integration("InstitutionalAssociateCodeService (isolated PostgreSQL schema)", () => {
  beforeAll(async () => {
    if (!canRun) return;
    prisma = new PrismaClient({ datasources: { db: { url: testUrl } } });
    await prisma.user.upsert({
      where: { id: 999 },
      update: {},
      create: { id: 999, email: `codegen-test-${Date.now()}@example.test` },
    });
    person = await prisma.person.create({
      data: {
        documentType: "DNI",
        documentNumber: `TST-${Date.now()}`,
        firstName: "Prueba",
        paternalLastName: "Código",
      },
    });
    otherPerson = await prisma.person.create({
      data: {
        documentType: "DNI",
        documentNumber: `TST-OTHER-${Date.now()}`,
        firstName: "Prueba",
        paternalLastName: "Otro",
      },
    });
    await prisma.membershipCategory.upsert({
      where: { code: "A" },
      update: { name: "Activo", isActive: true },
      create: { code: "A", name: "Activo", isActive: true, allowsLogin: true },
    });
    const sequence = await prisma.institutionalCodeSequence.upsert({
      where: { sequenceType_organizationCode: { sequenceType: "ASSOCIATE", organizationCode } },
      update: {
        lastValue: 100,
        paddingLength: 5,
        enabled: true,
        initializedAt: new Date(),
        source: "INTEGRATION_TEST",
      },
      create: {
        sequenceType: "ASSOCIATE",
        organizationCode,
        lastValue: 100,
        paddingLength: 5,
        enabled: true,
        initializedAt: new Date(),
        source: "INTEGRATION_TEST",
      },
    });
    sequenceId = sequence.id;
    service = new InstitutionalAssociateCodeService(prisma);
    process.env.INSTITUTIONAL_ASSOCIATE_CODE_GENERATION_ENABLED = "true";
    process.env.ASSOCIATE_INTERNAL_CODE_GENERATION_ENABLED = "false";
    process.env.ASSOCIATES_WRITES_ENABLED = "false";
    process.env.INSTITUTIONAL_CODE_COLLISION_POLICY = "ALERT_AND_SKIP";
  });

  beforeEach(async () => {
    if (!canRun) return;
    await resetSequence(100);
  });

  afterAll(async () => {
    if (!canRun) return;
    delete process.env.INSTITUTIONAL_ASSOCIATE_CODE_GENERATION_ENABLED;
    delete process.env.ASSOCIATE_INTERNAL_CODE_GENERATION_ENABLED;
    delete process.env.ASSOCIATES_WRITES_ENABLED;
    delete process.env.INSTITUTIONAL_CODE_COLLISION_POLICY;
    await prisma.$disconnect();
  });

  it("asigna 100 códigos únicos en concurrencia y preserva ceros", async () => {
    const concurrentPersons = await Promise.all(
      Array.from({ length: 100 }, (_, index) =>
        prisma.person.create({
          data: {
            documentType: "DNI",
            documentNumber: `TST-CONC-${Date.now()}-${index}`,
            firstName: "Concurrente",
            paternalLastName: `Asociado ${index}`,
          },
        }),
      ),
    );
    const results = await Promise.all(
      concurrentPersons.map((concurrentPerson, index) =>
        service.generate({
          personId: concurrentPerson.id,
          incorporationKey: key("UNIQUE", index),
          sourceType: "A",
          actor,
        }),
      ),
    );
    const codes = results.map((result) => result.code);
    expect(new Set(codes).size).toBe(100);
    expect(codes.sort()[0]).toBe("00101");
    expect(codes.sort()[99]).toBe("00200");
    expect(await currentSequence()).toBe(200);
    expect(await prisma.sieAssociateRecord.count({ where: { provider: "AFILIACIONES" } })).toBe(100);
  });

  it("100 solicitudes de la misma incorporación producen un solo código y un solo incremento", async () => {
    const results = await Promise.all(
      Array.from({ length: 100 }, () =>
        service.generate({
          personId: person.id,
          incorporationKey: key("SAME", 0),
          sourceType: "A",
          actor,
        }),
      ),
    );
    expect(new Set(results.map((result) => result.code)).size).toBe(1);
    expect(results[0].code).toBe("00101");
    expect(await currentSequence()).toBe(101);
    expect(await prisma.sieAssociateRecord.count({ where: { provider: "AFILIACIONES" } })).toBe(1);
  });

  it("revierte el incremento si la transacción falla", async () => {
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(
          `UPDATE "institutional_code_sequences" SET "last_value" = "last_value" + 1 WHERE "id" = ${sequenceId}`,
        );
        throw new Error("forced rollback");
      }),
    ).rejects.toThrow("forced rollback");
    expect(await currentSequence()).toBe(100);
  });

  it("salta una colisión de código histórico sin duplicar ni reutilizar", async () => {
    await prisma.sieAssociateRecord.create({
      data: {
        provider: "SIE",
        externalCode: "00101",
        sourceType: "X",
        linkStatus: "UNLINKED",
      },
    });
    const result = await service.generate({
      personId: person.id,
      incorporationKey: key("COLLISION", 0),
      sourceType: "A",
      actor,
    });
    expect(result.code).toBe("00102");
    expect(await currentSequence()).toBe(102);
    expect(await prisma.sieAssociateRecord.count({ where: { externalCode: "00102" } })).toBe(1);
  });

  it("bloquea por defecto una colisión histórica y registra auditoría", async () => {
    delete process.env.INSTITUTIONAL_CODE_COLLISION_POLICY;
    try {
      await prisma.sieAssociateRecord.create({
        data: {
          provider: "SIE",
          externalCode: "00101",
          sourceType: "X",
          linkStatus: "UNLINKED",
        },
      });
      await expect(
        service.generate({
          personId: person.id,
          incorporationKey: key("COLLISION_BLOCK", 0),
          sourceType: "A",
          actor,
        }),
      ).rejects.toMatchObject({ code: "HISTORICAL_COLLISION" });
      expect(await currentSequence()).toBe(100);
      expect(
        await prisma.auditLog.count({ where: { action: "INSTITUTIONAL_CODE_COLLISION" } }),
      ).toBe(1);
    } finally {
      process.env.INSTITUTIONAL_CODE_COLLISION_POLICY = "ALERT_AND_SKIP";
    }
  });

  it("bloquea en 99999 sin reiniciar ni ampliar", async () => {
    await resetSequence(99999);
    await expect(
      service.generate({
        personId: person.id,
        incorporationKey: key("LIMIT", 0),
        sourceType: "A",
        actor,
      }),
    ).rejects.toMatchObject({ code: "SEQUENCE_EXHAUSTED" });
    expect(await currentSequence()).toBe(99999);
  });

  it("genera 99999 como último código y luego bloquea", async () => {
    await resetSequence(99998);
    const last = await service.generate({
      personId: person.id,
      incorporationKey: key("BOUNDARY", 0),
      sourceType: "A",
      actor,
    });
    expect(last.code).toBe("99999");
    await expect(
      service.generate({
        personId: otherPerson.id,
        incorporationKey: key("BOUNDARY", 1),
        sourceType: "A",
        actor,
      }),
    ).rejects.toMatchObject({ code: "SEQUENCE_EXHAUSTED" });
  });

  it("resuelve el código AFILIACIONES_GENERATED para directorio y ficha", async () => {
    const generated = await service.generate({
      personId: person.id,
      incorporationKey: key("VIEW", 0),
      sourceType: "A",
      actor,
    });
    const personWithRecords = await prisma.person.findUnique({
      where: { id: person.id },
      select: {
        associateCode: true,
        sieAssociateRecords: {
          where: { linkStatus: "LINKED" },
          select: {
            externalCode: true,
            linkStatus: true,
            sourceType: true,
            category: { select: { code: true, mappedAffiliateType: true } },
          },
        },
      },
    });
    expect(resolveInstitutionalCode(personWithRecords)).toBe(generated.code);
  });
});
