/**
 * R13 — Bundle de estados histórico coherente.
 *
 * Deriva conjuntamente el estado general y los estados por área/pago/aval a
 * partir de la evidencia legacy (estado + flags), y valida de forma pura que el
 * bundle no contradiga las invariantes del ApplicationStatusCalculatorService.
 *
 * NO ejecuta el calculator (evita side effects); sólo replica sus reglas puras.
 */

import { determineStatuses, mapAffiliateType } from "./transformations";
import type { ApplicationStatus, EndorsementStatus, LegacyFicha } from "./types";

export type AreaStatus = "PENDING" | "UNDER_EVALUATION" | "OBSERVED" | "RESOLVED" | "APPROVED" | "REJECTED";

export interface LegacyStatusBundle {
  generalStatus: ApplicationStatus;
  associatesStatus: AreaStatus;
  logisticsStatus: AreaStatus;
  communicationsStatus: AreaStatus;
  committeeStatus: AreaStatus;
  paymentStatus: "PAID" | "PENDING";
  endorsementStatuses: EndorsementStatus[];
}

export function deriveLegacyStatusBundle(ficha: LegacyFicha): LegacyStatusBundle {
  const statuses = determineStatuses(ficha.estado);
  const general = statuses.appStatus;
  const isStudent = mapAffiliateType(ficha.modalidad) === "STUDENT";

  const deriveArea = (flag: number | null): AreaStatus => {
    if (flag === 1) return "APPROVED";
    if (general === "COMPLETED") return "APPROVED";
    if (general === "REJECTED") return "REJECTED";
    return "PENDING";
  };

  const associatesStatus = deriveArea(ficha.val_asociados);
  const logisticsStatus = deriveArea(ficha.val_logistica);
  const communicationsStatus = general === "COMPLETED" ? "APPROVED" : general === "REJECTED" ? "REJECTED" : "PENDING";
  const committeeStatus =
    general === "COMPLETED" ? "APPROVED" : general === "REJECTED" ? "REJECTED" : ficha.enviado_comite === 1 ? "APPROVED" : "PENDING";

  const paidByEvidence = Boolean(ficha.montot && Number(ficha.montot) > 0 && ficha.fechapago);
  const paymentStatus: "PAID" | "PENDING" =
    general === "COMPLETED" && !isStudent ? "PAID" : paidByEvidence ? "PAID" : "PENDING";

  const endorsementStatuses: EndorsementStatus[] = [];
  for (const flag of [ficha.intestaval1, ficha.intestaval2]) {
    if (flag == null) continue;
    endorsementStatuses.push(flag === 1 || general === "COMPLETED" ? "APPROVED" : "PENDING");
  }

  return { generalStatus: general, associatesStatus, logisticsStatus, communicationsStatus, committeeStatus, paymentStatus, endorsementStatuses };
}

export interface CoherenceResult {
  coherent: boolean;
  derived: ApplicationStatus;
  reason: string | null;
}

/**
 * Replica las reglas puras del calculator y compara con el generalStatus del
 * bundle. Si difieren, el bundle es incoherente.
 */
export function assertStatusBundleCoherent(bundle: LegacyStatusBundle, isStudent: boolean): CoherenceResult {
  const ok = (s: AreaStatus) => s === "APPROVED" || s === "RESOLVED";
  const logisticaOk = ok(bundle.logisticsStatus);
  const asociadosOk = ok(bundle.associatesStatus);
  const comiteOk = ok(bundle.committeeStatus);

  const approvedCount = bundle.endorsementStatuses.filter((s) => s === "APPROVED").length;
  const areApprovalsReady = isStudent || approvedCount >= 2;
  const isFlowCompleted = logisticaOk && asociadosOk && comiteOk && areApprovalsReady;

  const hasRejectedValidation = [bundle.associatesStatus, bundle.logisticsStatus, bundle.communicationsStatus, bundle.committeeStatus].some((s) => s === "REJECTED");
  const hasObservedValidation = [bundle.associatesStatus, bundle.logisticsStatus, bundle.communicationsStatus, bundle.committeeStatus].some((s) => s === "OBSERVED");
  const hasRejectedApproval = bundle.endorsementStatuses.some((s) => s === "REJECTED");
  const hasResolvedValidation = [bundle.associatesStatus, bundle.logisticsStatus, bundle.communicationsStatus, bundle.committeeStatus].some((s) => s === "RESOLVED");
  const hasAnyActivity = [bundle.associatesStatus, bundle.logisticsStatus, bundle.communicationsStatus, bundle.committeeStatus].some((s) => s !== "PENDING") || approvedCount > 0;

  const isPaid = bundle.paymentStatus === "PAID";
  const isPaymentResolved = isStudent || isPaid;

  let derived: ApplicationStatus = "PENDING";
  if (hasRejectedValidation) derived = "REJECTED";
  else if (hasObservedValidation || hasRejectedApproval) derived = "OBSERVED";
  else if (isFlowCompleted) derived = isPaymentResolved ? "COMPLETED" : "READY_FOR_PAYMENT";
  else if (hasResolvedValidation) derived = "RESOLVED";
  else if (hasAnyActivity) derived = "UNDER_EVALUACION";

  if (derived === bundle.generalStatus) return { coherent: true, derived, reason: null };
  return { coherent: false, derived, reason: `generalStatus=${bundle.generalStatus} no coincide con el derivado=${derived}` };
}
