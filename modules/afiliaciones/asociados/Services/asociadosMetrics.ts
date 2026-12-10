import { ApplicationStatus, SieLinkStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/**
 * Indicadores institucionales del padrón, calculados dinámicamente (no constantes).
 * Diferencian personas únicas de códigos institucionales y de excepciones de vinculación.
 */
export type DirectoryInstitutionalMetrics = {
  /** Personas únicas mostradas en el Directorio (postulantes V2 + históricos SIE). */
  personasAsociadas: number;
  /** Códigos institucionales SIE presentes en la base. */
  codigosInstitucionales: number;
  /** Personas vinculadas a más de un código institucional (reincorporaciones). */
  personasConMultiplesCodigos: number;
  /** Códigos institucionales sin persona vinculada (excepciones por revisar). */
  codigosPendientesVinculacion: number;
};

export async function getDirectoryInstitutionalMetrics(): Promise<DirectoryInstitutionalMetrics> {
  const [v2Light, histLight, codesCount, unlinkedCount, multiCode] = await Promise.all([
    prisma.membershipApplication.findMany({
      where: { status: ApplicationStatus.COMPLETED, deletedAt: null },
      select: { personId: true },
    }),
    prisma.sieAssociateRecord.findMany({
      where: {
        provider: "SIE",
        linkStatus: SieLinkStatus.LINKED,
        person: {
          deletedAt: null,
          applications: { none: { status: ApplicationStatus.COMPLETED, deletedAt: null } },
        },
      },
      select: { personId: true },
    }),
    prisma.sieAssociateRecord.count({ where: { provider: "SIE" } }),
    prisma.sieAssociateRecord.count({ where: { provider: "SIE", personId: null } }),
    prisma.sieAssociateRecord.groupBy({
      by: ["personId"],
      where: { provider: "SIE", personId: { not: null } },
      having: { personId: { _count: { gt: 1 } } },
    }),
  ]);

  const v2Unique = new Set(v2Light.map((row) => row.personId).filter((id): id is number => id !== null));
  const histUnique = new Set(histLight.map((row) => row.personId).filter((id): id is number => id !== null));

  return {
    personasAsociadas: v2Unique.size + histUnique.size,
    codigosInstitucionales: codesCount,
    personasConMultiplesCodigos: multiCode.length,
    codigosPendientesVinculacion: unlinkedCount,
  };
}
