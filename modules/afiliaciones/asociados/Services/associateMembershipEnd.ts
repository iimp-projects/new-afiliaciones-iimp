import { QuotaConcept } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { filterMembershipEndPersonIds } from "./asociadosQuery";

/**
 * IDs de personas cuya ultima cuota de membresia (concepto CUOTA) termina
 * dentro del rango. Se calcula con la cuota de mayor period_end por persona.
 * Devuelve undefined cuando no hay filtro (para no acotar la busqueda).
 */
export async function resolveMembershipEndPersonIds(from?: Date, to?: Date): Promise<number[] | undefined> {
  if (!from && !to) return undefined;

  const groups = await prisma.associateQuota.groupBy({
    by: ["personId"],
    where: {
      concept: QuotaConcept.CUOTA,
      personId: { not: null },
      periodEnd: { not: null },
      OR: [
        { paidAt: { not: null } },
        { financialStatus: "PAGADA" },
      ],
    },
    _max: { periodEnd: true },
  });

  return filterMembershipEndPersonIds(
    groups.map((group) => ({ personId: group.personId, periodEnd: group._max.periodEnd })),
    from,
    to,
  );
}
