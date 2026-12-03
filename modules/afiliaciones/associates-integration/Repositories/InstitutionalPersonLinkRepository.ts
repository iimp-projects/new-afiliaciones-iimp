import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type {
  CreateInstitutionalPersonLinkOutcome,
  InstitutionalPersonLinkRecord,
  PersonIdentitySnapshot,
} from "../Models/InstitutionalPersonLink";

export type CreateInstitutionalPersonLinkInput = {
  personId: number;
  epeCod: string;
  source: string;
  actorUserId: number | null;
  correlationId: string;
  expectedPerson: {
    documentType: string;
    documentNumber: string;
    firstName: string;
    paternalLastName: string;
    maternalLastName: string | null;
  };
};

export type LinkAuditInput = {
  action: string;
  code: string;
  personId: number | null;
  linkId?: number | null;
  epeCod?: string | null;
  actorUserId: number | null;
  correlationId: string;
};

export class InstitutionalPersonLinkRepository {
  public async getPerson(personId: number): Promise<PersonIdentitySnapshot | null> {
    const person = await prisma.person.findUnique({
      where: { id: personId },
      select: {
        id: true,
        documentType: true,
        documentNumber: true,
        firstName: true,
        paternalLastName: true,
        maternalLastName: true,
        associateCode: true,
        sieAssociateRecords: {
          select: {
            externalCode: true,
            linkStatus: true,
            sourceType: true,
            category: { select: { code: true, mappedAffiliateType: true } },
            updatedAt: true,
          },
        },
      },
    });
    if (!person) return null;
    return {
      ...person,
      sieRecords: person.sieAssociateRecords,
    };
  }

  public async getLinkByPerson(personId: number): Promise<InstitutionalPersonLinkRecord | null> {
    return prisma.siePersonLink.findUnique({ where: { personId } });
  }

  public async getLinkByEpeCod(epeCod: string): Promise<InstitutionalPersonLinkRecord | null> {
    return prisma.siePersonLink.findUnique({ where: { epeCod } });
  }

  public async createLinkAndAudit(input: CreateInstitutionalPersonLinkInput): Promise<CreateInstitutionalPersonLinkOutcome> {
    try {
      return await prisma.$transaction(async (tx) => {
        const person = await tx.person.findUnique({
          where: { id: input.personId },
          select: {
            id: true,
            documentType: true,
            documentNumber: true,
            firstName: true,
            paternalLastName: true,
            maternalLastName: true,
            sieAssociateRecords: {
              select: { linkStatus: true },
            },
          },
        });
        if (!person) return { kind: "PERSON_NOT_FOUND" };
        if (!samePerson(person, input.expectedPerson)) return { kind: "PERSON_CHANGED" };

        const linkedCodes = person.sieAssociateRecords.filter((record) => record.linkStatus === "LINKED");
        const hasConflict = person.sieAssociateRecords.some((record) => record.linkStatus === "CONFLICT");
        if (linkedCodes.length > 1 || hasConflict) return { kind: "REVIEW_REQUIRED" };

        const byPerson = await tx.siePersonLink.findUnique({ where: { personId: input.personId } });
        if (byPerson) {
          return byPerson.epeCod === input.epeCod
            ? { kind: "ALREADY_LINKED", link: byPerson }
            : { kind: "PERSON_ALREADY_LINKED", link: byPerson };
        }

        const byEpe = await tx.siePersonLink.findUnique({ where: { epeCod: input.epeCod } });
        if (byEpe) return { kind: "SIE_IDENTITY_ALREADY_LINKED", link: byEpe };

        const now = new Date();
        const link = await tx.siePersonLink.create({
          data: {
            personId: input.personId,
            epeCod: input.epeCod,
            source: input.source,
            linkedByUserId: input.actorUserId,
            linkedAt: now,
            lastVerifiedAt: now,
          },
        });

        await tx.auditLog.create({
          data: {
            traceId: input.correlationId,
            userId: input.actorUserId,
            action: "SIE_PERSON_LINK_CREATED",
            entity: "SiePersonLink",
            entityId: String(link.id),
            newValues: {
              personId: input.personId,
              epeCod: input.epeCod,
              source: input.source,
              result: "LINKED",
            },
          },
        });

        return { kind: "CREATED", link };
      });
    } catch (error) {
      const target = uniqueTarget(error);
      if (!target) throw error;
      return this.resolveUniqueConflict(input, target);
    }
  }

  public async auditOnly(input: LinkAuditInput): Promise<void> {
    try {
      await prisma.auditLog.create({
        data: {
          traceId: input.correlationId,
          userId: input.actorUserId,
          action: input.action,
          entity: "Person",
          entityId: input.personId === null ? null : String(input.personId),
          newValues: {
            code: input.code,
            ...(input.epeCod ? { epeCod: input.epeCod } : {}),
            ...(input.linkId ? { linkId: input.linkId } : {}),
          },
        },
      });
    } catch {
      // La auditoría de conflicto es best-effort; nunca cambia el resultado de la operación.
    }
  }

  private async resolveUniqueConflict(
    input: CreateInstitutionalPersonLinkInput,
    target: string,
  ): Promise<CreateInstitutionalPersonLinkOutcome> {
    const byPerson = await prisma.siePersonLink.findUnique({ where: { personId: input.personId } });
    if (byPerson) {
      return byPerson.epeCod === input.epeCod
        ? { kind: "ALREADY_LINKED", link: byPerson }
        : { kind: "PERSON_ALREADY_LINKED", link: byPerson };
    }
    const byEpe = await prisma.siePersonLink.findUnique({ where: { epeCod: input.epeCod } });
    if (byEpe) return { kind: "SIE_IDENTITY_ALREADY_LINKED", link: byEpe };
    throw new Error(`Conflicto de unicidad no resuelto (${target})`);
  }
}

function samePerson(
  person: {
    documentType: string;
    documentNumber: string;
    firstName: string;
    paternalLastName: string;
    maternalLastName: string | null;
  },
  expected: CreateInstitutionalPersonLinkInput["expectedPerson"],
): boolean {
  return person.documentType === expected.documentType
    && person.documentNumber === expected.documentNumber
    && person.firstName === expected.firstName
    && person.paternalLastName === expected.paternalLastName
    && (person.maternalLastName ?? null) === (expected.maternalLastName ?? null);
}

function uniqueTarget(error: unknown): string | null {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") return null;
  const target = error.meta?.target;
  if (Array.isArray(target)) return target.join(",");
  return typeof target === "string" ? target : null;
}
