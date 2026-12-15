import { resolveAssociateCode } from "@/modules/shared/Utils/associateCode";
import { isQuotaDebtExigible } from "@/modules/afiliaciones/quotas/Services/quotaExigibility";

export type InstitutionalCodeStatus = "CONFIRMED" | "PENDING" | "NOT_AVAILABLE";

export interface InstitutionalCodeView {
  code: string | null;
  status: InstitutionalCodeStatus;
}

type QuotaLike = {
  concept?: string | null;
  accountingStatus?: string | null;
  financialStatus?: string | null;
  financialDataQuality?: unknown;
  year?: number | null;
  periodStart?: Date | string | null;
  periodEnd?: Date | string | null;
  paidAt?: Date | string | null;
  isPresentInLastSuccessfulSync?: boolean | null;
  lastSeenAt?: Date | string | null;
};

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function peruYear(now: Date): number {
  const value = new Intl.DateTimeFormat("en-US", { timeZone: "America/Lima", year: "numeric" }).format(now);
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : now.getUTCFullYear();
}

/**
 * El codigo institucional solo se marca CONFIRMED cuando la logica global ya
 * lo resolvio (SieAssociateRecord LINKED o AssociateIntegration SYNCED).
 * Si hay postulacion completada y aun no hay codigo, queda PENDING.
 */
export function resolveInstitutionalCodeView(user: any): InstitutionalCodeView {
  const code = typeof user?.institutionalCode === "string" && user.institutionalCode.trim()
    ? user.institutionalCode.trim()
    : null;
  if (code) return { code, status: "CONFIRMED" };

  const applications = Array.isArray(user?.person?.applications) ? user.person.applications : [];
  const hasCompletedApplication = applications.some((application: any) => application?.status === "COMPLETED");
  if (hasCompletedApplication) return { code: null, status: "PENDING" };
  return { code: null, status: "NOT_AVAILABLE" };
}

/** Codigo interno almacenado (A-#####). Nunca se genera uno nuevo para mostrar. */
export function resolveInternalCode(user: any): string | null {
  const code = resolveAssociateCode(user?.person ?? null);
  return code && code.trim() ? code.trim() : null;
}

/**
 * Cuotas pendientes segun el snapshot local de SIE. No interpreta FACTURADO
 * como PAGADO: solo cuenta PENDIENTE. snapshotAt es la ultima vez que la
 * sincronizacion vio la cuota.
 */
export function resolvePendingQuotaSummary(
  quotas: readonly QuotaLike[] | null | undefined,
  now: Date = new Date(),
): { count: number; snapshotAt: Date | null } | null {
  if (!Array.isArray(quotas) || quotas.length === 0) return null;
  // Sin estado contable no se puede afirmar "sin pendientes": se omite la fila.
  if (!quotas.some((quota) => typeof quota?.accountingStatus === "string" && quota.accountingStatus)) return null;
  const currentYear = peruYear(now);
  const pending = quotas.filter(
    (quota) =>
      isQuotaDebtExigible(quota) &&
      (quota?.year ?? 0) <= currentYear &&
      quota?.isPresentInLastSuccessfulSync !== false,
  );
  const snapshotAt = quotas.reduce<Date | null>((latest, quota) => {
    const seen = toDate(quota?.lastSeenAt);
    return seen && (!latest || seen > latest) ? seen : latest;
  }, null);
  return { count: pending.length, snapshotAt };
}

/**
 * Fin de membresia segun la ultima cuota CUOTA con pago confirmado
 * (paidAt o financialStatus PAGADA). Una cuota futura creada pero no pagada no
 * extiende la vigencia.
 */
export function resolveMembershipEnd(quotas: readonly QuotaLike[] | null | undefined): Date | null {
  if (!Array.isArray(quotas)) return null;
  return quotas.reduce<Date | null>((latest, quota) => {
    if (quota?.concept !== "CUOTA") return latest;
    const confirmedPaid = quota.paidAt != null || String(quota.financialStatus ?? "").toUpperCase() === "PAGADA";
    if (!confirmedPaid) return latest;
    const end = toDate(quota?.periodEnd);
    return end && (!latest || end > latest) ? end : latest;
  }, null);
}

/** Primera cuota CUOTA del snapshot, para "miembro desde" cuando no hay postulacion. */
export function resolveFirstMembershipDate(quotas: readonly QuotaLike[] | null | undefined): Date | null {
  if (!Array.isArray(quotas)) return null;
  return quotas.reduce<Date | null>((earliest, quota) => {
    if (quota?.concept !== "CUOTA") return earliest;
    const start = toDate(quota?.periodStart) ?? toDate(quota?.paidAt);
    return start && (!earliest || start < earliest) ? start : earliest;
  }, null);
}
