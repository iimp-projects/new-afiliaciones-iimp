export const SPECIAL_INSTITUTIONAL_CODES = new Set(["99990004"]);

export const CURRENT_MEMBERSHIP_STATUSES = new Set(["A", "E", "V", "H", "T"]);

export type InstitutionalCodeRecord = {
  externalCode?: string | null;
  linkStatus?: string | null;
  sourceType?: string | null;
  category?: {
    code?: string | null;
    mappedAffiliateType?: string | null;
  } | null;
};

export function normalizeInstitutionalCode(value: string | null | undefined): string | null {
  const code = String(value ?? "").trim();
  return code.length > 0 ? code : null;
}

export function isValidInstitutionalCode(value: string | null | undefined): boolean {
  const code = normalizeInstitutionalCode(value);
  return code !== null && /^\d{5}$/.test(code) && !SPECIAL_INSTITUTIONAL_CODES.has(code);
}

export function formatInstitutionalCodeNumber(value: number | string | null | undefined): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  if (!/^\d+$/.test(text)) return null;
  return text.length < 5 ? text.padStart(5, "0") : text;
}

/**
 * Elige el código institucional vigente sin inventar ni priorizar por máximo.
 *
 * - Un solo código válido: se muestra (aunque el estado sea histórico).
 * - Varios códigos: se muestra únicamente si hay un único estado vigente
 *   (A/E/V/H/T o categoría mapeada a ACTIVE/STUDENT). Si hay varios vigentes
 *   o ninguno, se devuelve null para revisión manual.
 */
export function selectCurrentInstitutionalCode(
  records: readonly InstitutionalCodeRecord[] | null | undefined,
): string | null {
  const valid = (records ?? []).filter((record) => {
    if (record.linkStatus && record.linkStatus !== "LINKED") return false;
    return isValidInstitutionalCode(record.externalCode);
  });
  if (valid.length === 0) return null;

  const unique = new Map<string, InstitutionalCodeRecord>();
  for (const record of valid) {
    const code = normalizeInstitutionalCode(record.externalCode);
    if (code && !unique.has(code)) unique.set(code, record);
  }
  if (unique.size === 1) return unique.keys().next().value ?? null;

  const current = [...unique.values()].filter((record) => {
    const status = String(record.category?.code ?? record.sourceType ?? "").trim();
    if (CURRENT_MEMBERSHIP_STATUSES.has(status)) return true;
    return record.category?.mappedAffiliateType === "ACTIVE" || record.category?.mappedAffiliateType === "STUDENT";
  });
  return current.length === 1 ? normalizeInstitutionalCode(current[0]?.externalCode) : null;
}
