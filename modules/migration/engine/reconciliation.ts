/**
 * Reconciliación contable de la migración.
 *
 * Invariante: SOURCE_TOTAL == MIGRATED + ALREADY_PRESENT + VALID_SKIPPED
 *             + MANUAL_REVIEW + FAILED  (UNACCOUNTED == 0).
 */

export interface EntityReconciliation {
  sourceTotal: number;
  migrated: number;
  alreadyPresent: number;
  validSkipped: number;
  manualReview: number;
  failed: number;
}

export interface ReconciliationSummary {
  sourceTotal: number;
  migrated: number;
  alreadyPresent: number;
  validSkipped: number;
  manualReview: number;
  failed: number;
  unaccounted: number;
}

/** Calcula el residuo no contabilizado (debe ser 0). */
export function unaccountedOf(r: EntityReconciliation): number {
  return (
    r.sourceTotal -
    (r.migrated + r.alreadyPresent + r.validSkipped + r.manualReview + r.failed)
  );
}

/** Totaliza la reconciliación de una entidad. */
export function summarize(r: EntityReconciliation): ReconciliationSummary {
  return {
    sourceTotal: r.sourceTotal,
    migrated: r.migrated,
    alreadyPresent: r.alreadyPresent,
    validSkipped: r.validSkipped,
    manualReview: r.manualReview,
    failed: r.failed,
    unaccounted: unaccountedOf(r),
  };
}

/** Lanza si algún registro quedó sin contabilizar. */
export function assertFullyAccounted(r: EntityReconciliation, label: string): void {
  const missing = unaccountedOf(r);
  if (missing !== 0) {
    throw new Error(
      `Reconciliación incompleta para "${label}": ${missing} registro(s) no contabilizado(s).`,
    );
  }
}

export interface DocumentReconciliation {
  references: number;
  attachable: number;
  missing: number;
  invalid: number;
  manualReview: number;
  validSkipped: number;
}

/** Invariante documental: references == attachable + missing + invalid + manualReview + validSkipped. */
export function unaccountedDocuments(d: DocumentReconciliation): number {
  return (
    d.references -
    (d.attachable + d.missing + d.invalid + d.manualReview + d.validSkipped)
  );
}
