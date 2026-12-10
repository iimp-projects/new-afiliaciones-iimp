import { ApplicationStatus } from "@prisma/client";

/**
 * Prioridad de visualización del expediente: pendientes primero, luego
 * subsanados, en evaluación, observados, aptos para pago y completados.
 * Rechazados y borradores quedan al final.
 */
export const EXPEDIENTE_STATUS_PRIORITY: Record<ApplicationStatus, number> = {
  PENDING: 0,
  RESOLVED: 1,
  UNDER_EVALUACION: 2,
  OBSERVED: 3,
  READY_FOR_PAYMENT: 4,
  COMPLETED: 5,
  REJECTED: 6,
  DRAFT: 7,
};

export function expedienteStatusRank(status: ApplicationStatus | string | null | undefined): number {
  if (!status) return Number.MAX_SAFE_INTEGER;
  return EXPEDIENTE_STATUS_PRIORITY[status as ApplicationStatus] ?? Number.MAX_SAFE_INTEGER;
}

/**
 * Ordena por prioridad de estado y, dentro del mismo estado, por fecha de
 * creación (más reciente primero por defecto).
 */
export function compareExpedientesByStatus<T extends { status: ApplicationStatus | string | null; createdAt: Date | string }>(
  left: T,
  right: T,
  direction: "asc" | "desc" = "desc",
): number {
  const rankDiff = expedienteStatusRank(left.status) - expedienteStatusRank(right.status);
  if (rankDiff !== 0) return rankDiff;

  const leftTime = new Date(left.createdAt).getTime();
  const rightTime = new Date(right.createdAt).getTime();
  if (leftTime === rightTime) return 0;
  return direction === "asc" ? leftTime - rightTime : rightTime - leftTime;
}
