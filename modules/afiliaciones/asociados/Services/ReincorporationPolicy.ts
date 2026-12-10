/**
 * Política de reincorporación de asociados.
 *
 * Solo los estados terminales de SIE —Separado (X), Renunciante (R), Anulado (U)
 * y Fallecido (F)— pueden volver a postularse (reincorporación) para obtener un
 * nuevo código, aun repitiendo DNI y demás datos. El resto de estados mantiene
 * los bloqueos normales de postulación.
 *
 * No confundir con la categoría "E" (Estudiante ni "fallecido F"): el "F" es
 * el código terminal institucional, no la categoría de estudiante.
 */
export const REINCORPORABLE_SIE_CATEGORY_CODES = ["X", "R", "U", "F"] as const;

export type ReincorporableSieCategoryCode = (typeof REINCORPORABLE_SIE_CATEGORY_CODES)[number];

export function isReincorporableSieCategoryCode(code: string | null | undefined): boolean {
  return code != null && (REINCORPORABLE_SIE_CATEGORY_CODES as readonly string[]).includes(code);
}

type RecordWithCategory = {
  linkStatus?: string | null;
  category?: { code?: string | null } | null;
};

/**
 * True si alguna SieAssociateRecord LINKED de la persona está en un estado
 * terminal reincorporable (X/R/U/F).
 */
export function hasReincorporableHistory(
  records: ReadonlyArray<RecordWithCategory> | null | undefined,
): boolean {
  if (!Array.isArray(records)) return false;
  return records.some(
    (record) =>
      record != null &&
      (record.linkStatus == null || record.linkStatus === "LINKED") &&
      isReincorporableSieCategoryCode(record.category?.code),
  );
}
