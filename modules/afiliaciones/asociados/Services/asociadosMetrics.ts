import { prisma } from "@/lib/prisma";

/**
 * Total de códigos institucionales oficiales registrados en Afiliaciones.
 * Se calcula dinámicamente (no es un valor fijo).
 */
export type DirectoryInstitutionalMetrics = {
  codigosInstitucionales: number;
};

export async function getDirectoryInstitutionalMetrics(): Promise<DirectoryInstitutionalMetrics> {
  const codigosInstitucionales = await prisma.sieAssociateRecord.count({ where: { provider: "SIE" } });
  return { codigosInstitucionales };
}
