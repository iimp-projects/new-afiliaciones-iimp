import type { Prisma } from "@prisma/client";
import type { NormalizedQuota } from "../Models/QuotaModels";

/**
 * Sincroniza la categoría del registro SIE local (`sie_associate_records`) a
 * partir de las cuotas que SIE devuelve para una persona.
 *
 * Motivo: la categoría del registro SIE es un snapshot. Cuando un asociado
 * paga una reincorporación, las cuotas quedan con `membershipType =
 * Activo/Estudiante` y un periodo vigente, pero el registro puede seguir en una
 * categoría no vigente (X/R/U/F), quedando oculto en el directorio.
 *
 * Regla conservadora: solo se promueve de una categoría no vigente a
 * Activo/Estudiante cuando existe una cuota pagada cuyo periodo cubre el
 * momento de la sincronización. Nunca se degrada una categoría desde una cuota.
 */

const QUOTA_TYPE_TO_CATEGORY: Readonly<Record<string, { code: string; name: string }>> = {
  Activo: { code: "A", name: "Activo" },
  Estudiante: { code: "E", name: "Estudiante" },
};

const NON_VIGENTE_CODES = new Set(["X", "R", "U", "F"]);

export type ActiveMembershipCategory = { code: string; name: string };

type QuotaCategoryInput = Pick<NormalizedQuota, "concept" | "membershipType" | "paidAt" | "periodStart" | "periodEnd">;

export function isNonVigenteCategoryCode(code: string | null | undefined): boolean {
  return code != null && NON_VIGENTE_CODES.has(code);
}

/**
 * Determina la categoría vigente a partir de las cuotas normalizadas.
 * Devuelve `null` si no hay evidencia suficiente o si hay tipos vigentes
 * distintos (caso ambiguo que no debe resolverse automáticamente).
 */
export function resolveActiveMembershipCategory(
  quotas: readonly QuotaCategoryInput[],
  now: Date,
): ActiveMembershipCategory | null {
  const nowIso = toDateOnly(now);
  const codes = new Set<string>();
  for (const quota of quotas) {
    if (quota.concept !== "CUOTA") continue;
    if (!quota.paidAt) continue;
    if (!quota.periodStart || !quota.periodEnd) continue;
    if (quota.periodStart > nowIso || quota.periodEnd < nowIso) continue;
    const target = QUOTA_TYPE_TO_CATEGORY[quota.membershipType];
    if (target) codes.add(target.code);
  }
  if (codes.size !== 1) return null;
  const [code] = [...codes];
  return Object.values(QUOTA_TYPE_TO_CATEGORY).find((category) => category.code === code) ?? null;
}

export type MembershipCategorySyncClient = Pick<Prisma.TransactionClient, "sieAssociateRecord" | "membershipCategory">;

export type MembershipCategorySyncInput = {
  personId: number | null;
  quotas: readonly QuotaCategoryInput[];
  syncedAt: Date;
};

/**
 * Actualiza la categoría local del registro SIE LINKED de la persona cuando
 * pasa de una categoría no vigente a Activo/Estudiante. Devuelve `true` si
 * actualizó el registro.
 */
export async function syncQuotaMembershipCategory(
  tx: MembershipCategorySyncClient,
  input: MembershipCategorySyncInput,
): Promise<boolean> {
  if (input.personId == null) return false;
  const target = resolveActiveMembershipCategory(input.quotas, input.syncedAt);
  if (!target) return false;

  const record = await tx.sieAssociateRecord.findFirst({
    where: { personId: input.personId, provider: { in: ["SIE", "AFILIACIONES"] }, linkStatus: "LINKED" },
    select: { id: true, sourceType: true, category: { select: { code: true } } },
  });
  if (!record) return false;

  const currentCode = record.category?.code ?? record.sourceType ?? null;
  if (!isNonVigenteCategoryCode(currentCode)) return false;

  const category = await tx.membershipCategory.findFirst({
    where: { code: target.code },
    select: { id: true },
  });
  if (!category) return false;

  await tx.sieAssociateRecord.update({
    where: { id: record.id },
    data: {
      sourceType: target.code,
      sourceDescription: target.name,
      categoryId: category.id,
      lastSyncedAt: input.syncedAt,
    },
  });
  return true;
}

function toDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}
