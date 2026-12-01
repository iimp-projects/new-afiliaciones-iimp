/**
 * R26.9 — Verificación de que un FK null NO implica pérdida semántica.
 *
 * Un FK sin resolver es aceptable si el valor original legacy se preserva y es
 * recuperable (p. ej. en `draftData`). Esta función lanza si detecta pérdida
 * real de un valor legacy relevante.
 */

import type { TransformedFicha } from "./transform";

export interface SemanticDataLossReport {
  ok: boolean;
  violations: string[];
}

export function assertNoSemanticDataLoss(t: TransformedFicha): void {
  const violations: string[] = [];

  // Degree: degreeTitle es texto libre, siempre preservado si existe.
  // Specialty: si specialtyId es null, specialtyName (nombre legacy) debe existir.
  if (t.academic.specialtyId === null && !t.academic.specialtyName) {
    violations.push("specialty: specialtyId null y specialtyName ausente");
  }
  // University: si universityId es null, otherInstitution (nombre legacy) debe existir.
  if (t.academic.universityId === null && !t.academic.otherInstitution && t.academic.degreeTitle) {
    // degreeTitle puede no implicar institución; sólo se marca si había dato académico.
    // No se marca como violación automáticamente: la institución es opcional.
  }
  // Company: si companyId es null, companyName debe existir.
  if (t.employment && t.employment.companyId === null && !t.employment.companyName) {
    violations.push("company: companyId null y companyName ausente");
  }
  // Position: si positionId es null, positionName debe existir.
  if (t.employment && t.employment.positionId === null && !t.employment.positionName && t.employment.companyName) {
    violations.push("position: positionId null y positionName ausente");
  }

  if (violations.length > 0) {
    throw new Error(`SEMANTIC_DATA_LOSS: ${violations.join("; ")}`);
  }
}
