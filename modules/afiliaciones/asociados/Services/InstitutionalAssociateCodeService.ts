import { Prisma, PrismaClient, ValidationStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  assertCanGenerateInstitutionalCode,
  isSystemInstitutionalCodeActor,
  type InstitutionalCodeActor,
} from "./InstitutionalCodeAuthorization";
import { isValidInstitutionalCode } from "@/modules/shared/Utils/institutionalCode";

const SEQUENCE_TYPE = "ASSOCIATE";
const DEFAULT_ORGANIZATION = "001";
const MAX_FIVE_DIGITS = 99_999;
const REQUIRED_PADDING = 5;

export type InstitutionalCodeGenerationErrorCode =
  | "GENERATION_DISABLED"
  | "INTERNAL_GENERATION_ENABLED"
  | "UNAUTHORIZED"
  | "INVALID_INPUT"
  | "PERSON_NOT_FOUND"
  | "PERSON_CONFLICT"
  | "APPLICATION_NOT_ELIGIBLE"
  | "CATEGORY_NOT_FOUND"
  | "SEQUENCE_NOT_INITIALIZED"
  | "SEQUENCE_DISABLED"
  | "SEQUENCE_EXHAUSTED"
  | "INVALID_PADDING"
  | "INCORPORATION_KEY_CONFLICT"
  | "EXISTING_CODE_REVIEW"
  | "MULTIPLE_HISTORICAL_CODES"
  | "SPECIAL_CODE_REVIEW"
  | "UNRESOLVED_INCORPORATION"
  | "INVALID_AUTHORIZATION_REFERENCE"
  | "HISTORICAL_COLLISION"
  | "SIE_WRITES_STILL_ENABLED"
  | "COLLISION";

export class InstitutionalCodeGenerationError extends Error {
  public constructor(
    message: string,
    public readonly code: InstitutionalCodeGenerationErrorCode,
  ) {
    super(message);
    this.name = "InstitutionalCodeGenerationError";
  }
}

export type InstitutionalIncorporationType = "NEW" | "REINGRESO" | "RENEWAL" | "CATEGORY_CHANGE";

export type GenerateInstitutionalCodeInput = {
  personId: number;
  incorporationKey: string;
  sourceType: string;
  organizationCode?: string;
  applicationId?: number | null;
  incorporationType?: InstitutionalIncorporationType;
  authorizationReference?: string | null;
  actor: InstitutionalCodeActor;
  correlationId?: string;
};

export type GenerateInstitutionalCodeResult = {
  code: string;
  created: boolean;
  sequenceId: number;
  recordId: number;
  reason?: string;
};

export function isInstitutionalCodeGenerationEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = (env.INSTITUTIONAL_ASSOCIATE_CODE_GENERATION_ENABLED ?? "").trim().toLowerCase();
  return value === "true" || value === "1";
}

export function isInternalCodeGenerationEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = (env.ASSOCIATE_INTERNAL_CODE_GENERATION_ENABLED ?? "").trim().toLowerCase();
  return value === "true" || value === "1";
}

export function isSieAssociateWriteEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = (env.ASSOCIATES_WRITES_ENABLED ?? "").trim().toLowerCase();
  return value === "true" || value === "1";
}

export function getInstitutionalCollisionPolicy(env: NodeJS.ProcessEnv = process.env): "BLOCK" | "ALERT_AND_SKIP" {
  return (env.INSTITUTIONAL_CODE_COLLISION_POLICY ?? "").trim().toUpperCase() === "ALERT_AND_SKIP"
    ? "ALERT_AND_SKIP"
    : "BLOCK";
}

function normalizeKey(value: string): string {
  return value.trim();
}

export class InstitutionalAssociateCodeService {
  public constructor(private readonly db: PrismaClient = prisma) {}

  public async generate(
    input: GenerateInstitutionalCodeInput,
  ): Promise<GenerateInstitutionalCodeResult> {
    assertCanGenerateInstitutionalCode(input.actor);

    if (!isInstitutionalCodeGenerationEnabled()) {
      throw new InstitutionalCodeGenerationError(
        "La generación institucional está deshabilitada.",
        "GENERATION_DISABLED",
      );
    }
    if (isInternalCodeGenerationEnabled()) {
      throw new InstitutionalCodeGenerationError(
        "La generación alfanumérica interna debe estar deshabilitada antes de generar códigos institucionales.",
        "INTERNAL_GENERATION_ENABLED",
      );
    }
    if (isSieAssociateWriteEnabled()) {
      throw new InstitutionalCodeGenerationError(
        "El alta de asociados en SIE sigue habilitada; no se puede generar un código local en paralelo.",
        "SIE_WRITES_STILL_ENABLED",
      );
    }

    const actorUserId = isSystemInstitutionalCodeActor(input.actor) ? null : input.actor.userId;
    const incorporationKey = normalizeKey(input.incorporationKey);
    if (!incorporationKey || !Number.isInteger(input.personId) || input.personId < 1) {
      throw new InstitutionalCodeGenerationError("Incorporación o persona inválida.", "INVALID_INPUT");
    }
    const organizationCode = (input.organizationCode ?? DEFAULT_ORGANIZATION).trim() || DEFAULT_ORGANIZATION;

    let lastError: unknown;
    let attemptedCode: string | null = null;
    let attemptedSequenceId: number | null = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        return await this.db.$transaction(async (tx) => {
          const existing = await tx.sieAssociateRecord.findUnique({
            where: { incorporationKey },
            select: { id: true, externalCode: true, personId: true, sequenceId: true },
          });
          if (existing) {
            if (existing.personId !== input.personId) {
              throw new InstitutionalCodeGenerationError(
                "La clave de incorporación ya pertenece a otra persona.",
                "INCORPORATION_KEY_CONFLICT",
              );
            }
            return {
              code: existing.externalCode,
              created: false,
              sequenceId: existing.sequenceId ?? 0,
              recordId: existing.id,
            };
          }

          const person = await tx.person.findUnique({
            where: { id: input.personId },
            select: { id: true, deletedAt: true },
          });
          if (!person || person.deletedAt) {
            throw new InstitutionalCodeGenerationError("No existe una persona local válida.", "PERSON_NOT_FOUND");
          }

          if (input.applicationId != null) {
            const application = await tx.membershipApplication.findUnique({
              where: { id: input.applicationId },
              select: {
                id: true,
                personId: true,
                status: true,
                deletedAt: true,
                associateIntegration: { select: { status: true, externalAssociateCode: true } },
              },
            });
            if (
              !application ||
              application.deletedAt ||
              application.status !== "COMPLETED" ||
              application.personId !== input.personId
            ) {
              throw new InstitutionalCodeGenerationError(
                "La incorporación no está completada o no pertenece a la persona.",
                "APPLICATION_NOT_ELIGIBLE",
              );
            }
            if (
              application.associateIntegration?.status === "SYNCED" &&
              application.associateIntegration.externalAssociateCode != null
            ) {
              return {
                code: String(application.associateIntegration.externalAssociateCode).padStart(5, "0"),
                created: false,
                sequenceId: 0,
                recordId: 0,
                reason: "SIE_INTEGRATION_EXISTING",
              };
            }
          }

          const incorporationType = input.incorporationType ?? "NEW";
          if (incorporationType === "REINGRESO") {
            if (input.applicationId == null) {
              throw new InstitutionalCodeGenerationError(
                "El reingreso requiere una postulación completada como soporte.",
                "INVALID_AUTHORIZATION_REFERENCE",
              );
            }
            const reference = String(input.authorizationReference ?? "").trim();
            const match = /^COMMITTEE:(\d+)$/.exec(reference);
            if (!match) {
              throw new InstitutionalCodeGenerationError(
                "La referencia de reingreso debe tener el formato COMMITTEE:<id>.",
                "INVALID_AUTHORIZATION_REFERENCE",
              );
            }
            const validationId = Number(match[1]);
            const authorization = await tx.membershipValidation.findFirst({
              where: {
                id: validationId,
                applicationId: input.applicationId,
                status: { in: [ValidationStatus.APPROVED, ValidationStatus.RESOLVED] },
                department: { code: "COMITE" },
              },
              select: { id: true },
            });
            if (!authorization) {
              throw new InstitutionalCodeGenerationError(
                "La referencia de reingreso no corresponde a una aprobación de comité válida.",
                "INVALID_AUTHORIZATION_REFERENCE",
              );
            }
          }

          const conflictCount = await tx.sieAssociateRecord.count({
            where: { personId: input.personId, linkStatus: "CONFLICT" },
          });
          if (conflictCount > 0) {
            throw new InstitutionalCodeGenerationError(
              "La persona tiene registros institucionales en conflicto.",
              "PERSON_CONFLICT",
            );
          }

          const historical = await tx.sieAssociateRecord.findMany({
            where: { personId: input.personId },
            select: { id: true, externalCode: true, linkStatus: true, sequenceId: true },
          });
          const authorizedReingreso =
            incorporationType === "REINGRESO" && Boolean(input.authorizationReference?.trim());
          if (incorporationType === "REINGRESO" && !authorizedReingreso) {
            throw new InstitutionalCodeGenerationError(
              "El reingreso requiere una referencia de autorización verificable.",
              "UNRESOLVED_INCORPORATION",
            );
          }

          const validHistorical = historical.filter(
            (record) => record.linkStatus === "LINKED" && isValidInstitutionalCode(record.externalCode),
          );
          if (validHistorical.length > 1 && !authorizedReingreso) {
            throw new InstitutionalCodeGenerationError(
              "La persona tiene múltiples códigos históricos; se requiere resolver la incorporación correspondiente.",
              "MULTIPLE_HISTORICAL_CODES",
            );
          }
          if (validHistorical.length >= 1) {
            if (incorporationType === "REINGRESO" && authorizedReingreso) {
              // Reingreso autorizado: se permite un nuevo código preservando todo el histórico.
            } else if (validHistorical.length === 1) {
              return {
                code: validHistorical[0].externalCode,
                created: false,
                sequenceId: validHistorical[0].sequenceId ?? 0,
                recordId: validHistorical[0].id,
                reason: "EXISTING_HISTORICAL_CODE",
              };
            } else {
              throw new InstitutionalCodeGenerationError(
                "La persona tiene múltiples códigos históricos; se requiere resolver la incorporación correspondiente.",
                "MULTIPLE_HISTORICAL_CODES",
              );
            }
          } else if (historical.length > 0) {
            throw new InstitutionalCodeGenerationError(
              "La persona tiene registros institucionales sin un código vigente verificable.",
              "UNRESOLVED_INCORPORATION",
            );
          }

          const category = await tx.membershipCategory.findUnique({
            where: { code: input.sourceType },
            select: { id: true, code: true, name: true, isActive: true },
          });
          if (!category || !category.isActive) {
            throw new InstitutionalCodeGenerationError(
              "No existe una categoría activa para el tipo de asociado.",
              "CATEGORY_NOT_FOUND",
            );
          }

          const sequence = await tx.institutionalCodeSequence.findUnique({
            where: {
              sequenceType_organizationCode: {
                sequenceType: SEQUENCE_TYPE,
                organizationCode,
              },
            },
            select: {
              id: true,
              lastValue: true,
              paddingLength: true,
              enabled: true,
              initializedAt: true,
            },
          });
          if (!sequence || sequence.initializedAt == null) {
            throw new InstitutionalCodeGenerationError(
              "La secuencia institucional no está inicializada.",
              "SEQUENCE_NOT_INITIALIZED",
            );
          }
          if (!sequence.enabled) {
            throw new InstitutionalCodeGenerationError(
              "La secuencia institucional está deshabilitada.",
              "SEQUENCE_DISABLED",
            );
          }
          if (sequence.paddingLength !== REQUIRED_PADDING) {
            throw new InstitutionalCodeGenerationError(
              "La longitud institucional debe ser de 5 dígitos.",
              "INVALID_PADDING",
            );
          }
          if (sequence.lastValue >= MAX_FIVE_DIGITS) {
            throw new InstitutionalCodeGenerationError(
              "La secuencia institucional alcanzó el límite de 5 dígitos.",
              "SEQUENCE_EXHAUSTED",
            );
          }

          const rows = await tx.$queryRaw<Array<{ last_value: number }>>`
            UPDATE "institutional_code_sequences"
            SET "last_value" = "last_value" + 1,
                "updated_at" = NOW()
            WHERE "id" = ${sequence.id}
              AND "enabled" = true
              AND "initialized_at" IS NOT NULL
              AND "last_value" < ${MAX_FIVE_DIGITS}
            RETURNING "last_value"
          `;
          const nextValue = rows[0]?.last_value;
          if (nextValue == null) {
            throw new InstitutionalCodeGenerationError(
              "No se pudo reservar el correlativo institucional.",
              "SEQUENCE_EXHAUSTED",
            );
          }

          const code = String(nextValue).padStart(sequence.paddingLength, "0");
          attemptedCode = code;
          attemptedSequenceId = sequence.id;
          const now = new Date();
          const record = await tx.sieAssociateRecord.create({
            data: {
              provider: "AFILIACIONES",
              externalCode: code,
              origin: "AFILIACIONES_GENERATED",
              incorporationKey,
              organizationCode,
              sourceType: category.code,
              sourceDescription: category.name,
              personId: input.personId,
              categoryId: category.id,
              linkStatus: "LINKED",
              assignedAt: now,
              assignedBy: actorUserId,
              sequenceId: sequence.id,
            },
            select: { id: true, externalCode: true },
          });

          await tx.auditLog.create({
            data: {
              traceId: input.correlationId ?? null,
              userId: actorUserId,
              action: "INSTITUTIONAL_CODE_ASSIGNED",
              entity: "SieAssociateRecord",
              entityId: code,
              newValues: {
                code,
                personId: input.personId,
                incorporationKey,
                organizationCode,
                sourceType: category.code,
                sequenceId: sequence.id,
                origin: "AFILIACIONES_GENERATED",
                assignedBy: actorUserId,
                actorType: isSystemInstitutionalCodeActor(input.actor) ? "SYSTEM" : "USER",
                sourceEvent: input.actor.source ?? null,
                authorizedByUserId: input.actor.authorizedByUserId ?? null,
                applicationId: input.applicationId ?? null,
                incorporationType: input.incorporationType ?? "NEW",
              },
            },
          });

          return {
            code: record.externalCode,
            created: true,
            sequenceId: sequence.id,
            recordId: record.id,
          };
        });
      } catch (error) {
        lastError = error;
        if (error instanceof InstitutionalCodeGenerationError) throw error;

        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          const target = error.meta?.target;
          const fields = Array.isArray(target) ? target.join(",") : String(target ?? "");
          if (fields.includes("incorporation_key") || fields.includes("sie_associate_records_incorporation_key_key")) {
            const existing = await this.db.sieAssociateRecord.findUnique({
              where: { incorporationKey },
              select: { id: true, externalCode: true, personId: true, sequenceId: true },
            });
            if (existing) {
              if (existing.personId !== input.personId) {
                throw new InstitutionalCodeGenerationError(
                  "La clave de incorporación ya pertenece a otra persona.",
                  "INCORPORATION_KEY_CONFLICT",
                );
              }
              return {
                code: existing.externalCode,
                created: false,
                sequenceId: existing.sequenceId ?? 0,
                recordId: existing.id,
              };
            }
          }
          if (fields.includes("external_code") || fields.includes("sie_associate_records_external_code_key")) {
            const policy = getInstitutionalCollisionPolicy();
            let auditOk = true;
            try {
              await this.db.auditLog.create({
                data: {
                  traceId: input.correlationId ?? null,
                  userId: actorUserId,
                  action: "INSTITUTIONAL_CODE_COLLISION",
                  entity: "InstitutionalCodeSequence",
                  entityId: String(attemptedSequenceId ?? ""),
                  newValues: {
                    attemptedCode,
                    personId: input.personId,
                    incorporationKey,
                    organizationCode,
                    policy,
                    applicationId: input.applicationId ?? null,
                  },
                },
              });
            } catch {
              auditOk = false;
            }

            if (policy === "ALERT_AND_SKIP" && auditOk) {
              const sequence = await this.db.institutionalCodeSequence.findUnique({
                where: {
                  sequenceType_organizationCode: {
                    sequenceType: SEQUENCE_TYPE,
                    organizationCode,
                  },
                },
                select: { id: true },
              });
              if (sequence) {
                await this.db.institutionalCodeSequence.update({
                  where: { id: sequence.id },
                  data: { lastValue: { increment: 1 } },
                });
                attemptedCode = null;
                continue;
              }
            }

            throw new InstitutionalCodeGenerationError(
              `Colisión inesperada con el código histórico ${attemptedCode ?? "(desconocido)"}; se requiere reconciliación administrativa.`,
              "HISTORICAL_COLLISION",
            );
          }
        }
        throw error;
      }
    }

    throw new InstitutionalCodeGenerationError(
      "No se pudo asignar un código institucional único después de varios intentos.",
      "COLLISION",
    );
  }
}

export const institutionalAssociateCodeService = new InstitutionalAssociateCodeService();

