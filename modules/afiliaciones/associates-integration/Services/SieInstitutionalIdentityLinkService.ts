import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isInternalCodeGenerationEnabled } from "@/modules/afiliaciones/asociados/Services/InstitutionalAssociateCodeService";
import { selectPrincipalInstitutionalCode } from "@/modules/shared/Utils/institutionalCode";

const SIE_DOCUMENT_TYPE_BY_VALUE: Readonly<Record<string, string>> = {
  DNI: "1",
  CE: "4",
  PASSPORT: "7",
  "1": "1",
  "4": "4",
  "7": "7",
};

const MAX_INSTITUTIONAL_CODE = 99999;

type LinkResult = { linked: boolean; reason?: string };
type LinkDb = Pick<Prisma.TransactionClient, "person" | "associateQuota">;

/**
 * Vincula la identidad institucional de una postulación completada usando
 * únicamente códigos existentes en la base local o generados localmente.
 * El código externo devuelto por SIE no crea ni sobrescribe códigos locales.
 */
export async function linkSieInstitutionalIdentityFromApplication(input: {
  applicationId: number;
  externalAssociateCode: number | null;
}): Promise<LinkResult> {
  const { applicationId, externalAssociateCode } = input;
  if (isInternalCodeGenerationEnabled()) return { linked: false, reason: "SKIPPED" };
  const application = await prisma.membershipApplication.findUnique({
    where: { id: applicationId },
    select: { personId: true, documentType: true, documentNumber: true, affiliateType: true },
  });
  const personId = application?.personId;
  if (!personId || !application) return { linked: false, reason: "NO_PERSON" };
  const person = await prisma.person.findUnique({
    where: { id: personId },
    select: { associateCode: true },
  });
  if (!person) return { linked: false, reason: "NO_PERSON_LOCAL" };

  const incorporationKey = `APPLICATION:${applicationId}`;
  const existingByKey = await prisma.sieAssociateRecord.findUnique({
    where: { incorporationKey },
    select: { id: true, externalCode: true, personId: true, linkStatus: true },
  });
  if (existingByKey) {
    if (existingByKey.personId !== personId) return { linked: false, reason: "INCORPORATION_KEY_CONFLICT" };
    await ensurePersonAndQuotas(prisma, personId, existingByKey.externalCode, person.associateCode);
    return { linked: true, reason: existingByKey.linkStatus === "LINKED" ? "ALREADY_LINKED" : "LINKED_EXISTING" };
  }

  if (person.associateCode) {
    const linkedCode = await prisma.sieAssociateRecord.findFirst({
      where: { personId, linkStatus: "LINKED", externalCode: person.associateCode },
      select: { id: true },
    });
    if (linkedCode) {
      await ensurePersonAndQuotas(prisma, personId, person.associateCode, person.associateCode);
      return { linked: true, reason: "EXISTING_LOCAL_CODE" };
    }
    return { linked: false, reason: "PERSON_ALREADY_HAS_CODE" };
  }

  const localLinkedRecords = await prisma.sieAssociateRecord.findMany({
    where: { personId, linkStatus: "LINKED" },
    select: {
      externalCode: true,
      linkStatus: true,
      sourceType: true,
      vigente: true,
      category: { select: { code: true, mappedAffiliateType: true } },
    },
  });
  const localCode = selectPrincipalInstitutionalCode(localLinkedRecords);
  if (localCode) {
    await ensurePersonAndQuotas(prisma, personId, localCode, person.associateCode);
    return { linked: true, reason: "EXISTING_LOCAL_CODE" };
  }

  const sourceDocumentType = SIE_DOCUMENT_TYPE_BY_VALUE[application.documentType] ?? application.documentType;
  const sourceType = application.affiliateType === "STUDENT" ? "E" : "A";
  const requestedCode = externalAssociateCode == null ? null : String(externalAssociateCode);
  const existing = requestedCode
    ? await prisma.sieAssociateRecord.findUnique({
        where: { externalCode: requestedCode },
        select: { id: true, personId: true, documentNumber: true },
      })
    : null;
  const canLinkLocalExisting = existing != null
    && (existing.personId == null || existing.personId === personId)
    && (existing.personId === personId || existing.documentNumber == null || existing.documentNumber === application.documentNumber);

  if (existing && canLinkLocalExisting) {
    await prisma.$transaction(async (tx) => {
      await tx.sieAssociateRecord.update({
        where: { id: existing.id },
        data: {
          personId,
          linkStatus: "LINKED",
          sourceDocumentType,
          documentNumber: application.documentNumber,
          sourceType,
          lastSyncedAt: new Date(),
        },
      });
      await ensurePersonAndQuotas(tx, personId, requestedCode ?? "", person.associateCode);
    });
    return { linked: true, reason: "LINKED_EXISTING" };
  }

  return allocateLocalCode({
    applicationId,
    personId,
    requestedCode,
    existingRecordId: existing?.id ?? null,
    sourceDocumentType,
    documentNumber: application.documentNumber,
    sourceType,
    personAssociateCode: person.associateCode,
  });
}

async function allocateLocalCode(input: {
  applicationId: number;
  personId: number;
  requestedCode: string | null;
  existingRecordId: number | null;
  sourceDocumentType: string;
  documentNumber: string;
  sourceType: string;
  personAssociateCode: string | null;
}): Promise<LinkResult> {
  const incorporationKey = `APPLICATION:${input.applicationId}`;
  const category = await prisma.membershipCategory.findUnique({
    where: { code: input.sourceType },
    select: { id: true, name: true },
  });

  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx) => {
        const existingByKey = await tx.sieAssociateRecord.findUnique({
          where: { incorporationKey },
          select: { id: true, externalCode: true, personId: true, linkStatus: true },
        });
        if (existingByKey) {
          if (existingByKey.personId !== input.personId) return { linked: false, reason: "INCORPORATION_KEY_CONFLICT" };
          await ensurePersonAndQuotas(tx, input.personId, existingByKey.externalCode, input.personAssociateCode);
          return { linked: true, reason: existingByKey.linkStatus === "LINKED" ? "ALREADY_LINKED" : "LINKED_EXISTING" };
        }

        const assignedCode = await findNextAvailableInstitutionalCode(tx);
        const now = new Date();
        const created = await tx.sieAssociateRecord.create({
          data: {
            provider: "AFILIACIONES",
            externalCode: assignedCode,
            origin: "AFILIACIONES_GENERATED",
            incorporationKey,
            sourceDocumentType: input.sourceDocumentType,
            documentNumber: input.documentNumber,
            sourceType: input.sourceType,
            sourceDescription: category?.name ?? null,
            personId: input.personId,
            categoryId: category?.id ?? null,
            linkStatus: "LINKED",
            assignedAt: now,
            lastSyncedAt: now,
          },
          select: { id: true, externalCode: true },
        });
        await ensurePersonAndQuotas(tx, input.personId, created.externalCode, input.personAssociateCode);
        await tx.auditLog.create({
          data: {
            action: "SIE_IDENTITY_LINK_LOCAL_CODE_ASSIGNED",
            entity: "SieAssociateRecord",
            entityId: String(created.id),
            oldValues: {
              requestedSieCode: input.requestedCode,
              collisionRecordId: input.existingRecordId,
            },
            newValues: {
              assignedCode: created.externalCode,
              personId: input.personId,
              applicationId: input.applicationId,
              incorporationKey,
              collisionRecordId: input.existingRecordId,
            },
          },
        });
        return { linked: true, reason: "LOCAL_CODE_GENERATED" };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") continue;
      throw error;
    }
  }

  throw new Error("No se pudo generar un código institucional libre para el asociado.");
}

async function findNextAvailableInstitutionalCode(tx: Prisma.TransactionClient): Promise<string> {
  const rows = await tx.$queryRaw<Array<{ max_code: number | null }>>`
    SELECT MAX(code_num)::int AS max_code
    FROM (
      SELECT "external_code"::int AS code_num
      FROM "sie_associate_records"
      WHERE "external_code" ~ '^[0-9]{1,5}$'
      UNION ALL
      SELECT "associate_code"::int AS code_num
      FROM "persons"
      WHERE "associate_code" ~ '^[0-9]{1,5}$'
    ) AS used_codes
  `;
  const max = Number(rows[0]?.max_code ?? 0);
  if (!Number.isInteger(max) || max < 0 || max >= MAX_INSTITUTIONAL_CODE) {
    throw new Error("No hay códigos institucionales disponibles.");
  }
  return String(max + 1).padStart(5, "0");
}

async function ensurePersonAndQuotas(
  db: LinkDb,
  personId: number,
  code: string,
  currentAssociateCode: string | null,
): Promise<void> {
  if (!currentAssociateCode) {
    await db.person.updateMany({
      where: { id: personId, associateCode: null },
      data: { associateCode: code },
    });
  }
  await db.associateQuota.updateMany({
    where: { personId, institutionalCode: null },
    data: { institutionalCode: code },
  });
}
