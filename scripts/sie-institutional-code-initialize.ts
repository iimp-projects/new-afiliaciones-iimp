import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { assertExecutionTarget } from "./sie-execution-guard";

const SEQUENCE_TYPE = "ASSOCIATE";
const DEFAULT_ORGANIZATION = "001";
const MAX_FIVE_DIGITS = 99_999;
const SPECIAL_CODES = new Set(["99990004"]);

type Mode = "preview" | "initialize";

function arg(name: string): string | null {
  const index = process.argv.indexOf(name);
  return index >= 0 ? (process.argv[index + 1] ?? null) : null;
}

function hasFlag(name: string): boolean {
  return process.argv.includes(name);
}

function flagValue(name: string): string {
  const value = (process.env[name] ?? "").trim().toLowerCase();
  return value === "true" || value === "1" ? "true" : "false";
}

async function localEvidence(prisma: PrismaClient) {
  const records = await prisma.sieAssociateRecord.findMany({
    where: { provider: "SIE" },
    select: { externalCode: true, linkStatus: true, origin: true },
  });
  const valid = records
    .map((record) => record.externalCode.trim())
    .filter((code) => /^\d{5}$/.test(code) && !SPECIAL_CODES.has(code))
    .map(Number);
  return {
    records: records.length,
    fiveDigitCodes: valid.length,
    maxFiveDigit: valid.length > 0 ? Math.max(...valid) : null,
    special99990004: records.filter((record) => record.externalCode === "99990004").length,
    unlinked: records.filter((record) => record.linkStatus === "UNLINKED").length,
    conflict: records.filter((record) => record.linkStatus === "CONFLICT").length,
    generatedOrigin: records.filter((record) => record.origin === "AFILIACIONES_GENERATED").length,
    internalCodes: await prisma.person.count({ where: { associateCode: { not: null } } }),
  };
}

async function main(): Promise<void> {
  const mode: Mode = process.argv[2] === "initialize" ? "initialize" : "preview";
  const organizationCode = (arg("--organization-code") ?? DEFAULT_ORGANIZATION).trim() || DEFAULT_ORGANIZATION;
  assertExecutionTarget(process.argv);
  const prisma = new PrismaClient();

  try {
    const evidence = await localEvidence(prisma);
    const sequence = await prisma.institutionalCodeSequence.findUnique({
      where: {
        sequenceType_organizationCode: {
          sequenceType: SEQUENCE_TYPE,
          organizationCode,
        },
      },
    });

    const flags = {
      ASSOCIATE_INTERNAL_CODE_GENERATION_ENABLED: flagValue("ASSOCIATE_INTERNAL_CODE_GENERATION_ENABLED"),
      INSTITUTIONAL_ASSOCIATE_CODE_GENERATION_ENABLED: flagValue("INSTITUTIONAL_ASSOCIATE_CODE_GENERATION_ENABLED"),
    };

    const preview = {
      mode,
      organizationCode,
      sequenceType: SEQUENCE_TYPE,
      flags,
      evidence,
      sequence: sequence
        ? {
            id: sequence.id,
            lastValue: sequence.lastValue,
            paddingLength: sequence.paddingLength,
            enabled: sequence.enabled,
            initializedAt: sequence.initializedAt?.toISOString() ?? null,
            initializedBy: sequence.initializedBy,
            source: sequence.source,
          }
        : null,
    };

    if (mode === "preview") {
      console.log(JSON.stringify(preview, null, 2));
      return;
    }

    if (!hasFlag("--confirm")) {
      console.log(JSON.stringify({ mode, error: "Falta --confirm para inicializar la secuencia." }, null, 2));
      return;
    }
    if (!hasFlag("--confirm-sie-generator-closed")) {
      console.log(JSON.stringify({ mode, error: "Falta --confirm-sie-generator-closed: no se puede inicializar sin cierre verificado del generador SIE." }, null, 2));
      return;
    }
    if (flags.INSTITUTIONAL_ASSOCIATE_CODE_GENERATION_ENABLED === "true") {
      console.log(JSON.stringify({ mode, error: "La generación institucional debe estar deshabilitada durante la inicialización." }, null, 2));
      return;
    }
    if (flags.ASSOCIATE_INTERNAL_CODE_GENERATION_ENABLED === "true") {
      console.log(JSON.stringify({ mode, error: "La generación alfanumérica interna debe estar deshabilitada." }, null, 2));
      return;
    }
    if (sequence?.initializedAt) {
      console.log(JSON.stringify({ mode, error: `La secuencia ya está inicializada (id ${sequence.id}); no se reinicializa.` }, null, 2));
      return;
    }

    const maxValidRaw = arg("--max-valid");
    const source = arg("--source")?.trim() ?? "";
    const actorRaw = arg("--actor-user-id");
    const maxValid = maxValidRaw == null ? NaN : Number(maxValidRaw);
    const actorUserId = actorRaw == null ? NaN : Number(actorRaw);

    if (!Number.isInteger(maxValid) || maxValid < 1 || maxValid > MAX_FIVE_DIGITS) {
      console.log(JSON.stringify({ mode, error: "--max-valid debe ser un entero entre 1 y 99999." }, null, 2));
      return;
    }
    if (SPECIAL_CODES.has(String(maxValid))) {
      console.log(JSON.stringify({ mode, error: "No se puede inicializar con un código especial." }, null, 2));
      return;
    }
    if (evidence.maxFiveDigit != null && maxValid < evidence.maxFiveDigit) {
      console.log(JSON.stringify({ mode, error: `--max-valid (${maxValid}) es menor que el máximo local verificado (${evidence.maxFiveDigit}).` }, null, 2));
      return;
    }
    if (!source) {
      console.log(JSON.stringify({ mode, error: "Falta --source con la evidencia/origen del máximo validado." }, null, 2));
      return;
    }
    if (!Number.isInteger(actorUserId) || actorUserId < 1) {
      console.log(JSON.stringify({ mode, error: "Falta --actor-user-id válido." }, null, 2));
      return;
    }

    const created = await prisma.$transaction(async (tx) => {
      const now = new Date();
      const row = await tx.institutionalCodeSequence.create({
        data: {
          sequenceType: SEQUENCE_TYPE,
          organizationCode,
          lastValue: maxValid,
          paddingLength: 5,
          enabled: false,
          initializedAt: now,
          initializedBy: actorUserId,
          source,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: actorUserId,
          action: "INSTITUTIONAL_CODE_SEQUENCE_INITIALIZED",
          entity: "InstitutionalCodeSequence",
          entityId: String(row.id),
          newValues: {
            sequenceType: SEQUENCE_TYPE,
            organizationCode,
            lastValue: maxValid,
            paddingLength: 5,
            enabled: false,
            source,
            initializedBy: actorUserId,
          },
        },
      });
      return row;
    });

    console.log(JSON.stringify({
      mode,
      initialized: true,
      sequenceId: created.id,
      lastValue: created.lastValue,
      paddingLength: created.paddingLength,
      enabled: created.enabled,
      nextCodeWouldBe: String(created.lastValue + 1).padStart(5, "0"),
      note: "La generación sigue deshabilitada. No se consumió ningún correlativo.",
    }, null, 2));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("institutional_code_sequences") || message.includes("does not exist")) {
      console.log(JSON.stringify({
        error: "Falta aplicar la migración aditiva 20261203170000_add_institutional_code_generator en esta base local.",
        detail: message,
      }, null, 2));
      return;
    }
    throw error;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
