export const SPECIAL_INSTITUTIONAL_CODES = new Set(["99990004"]);

export const CURRENT_MEMBERSHIP_STATUSES = new Set(["A", "E", "V", "H", "T"]);

export type InstitutionalCodeRecord = {
  externalCode?: string | null;
  linkStatus?: string | null;
  sourceType?: string | null;
  // SIE-ASSOCIATE-FULL-MIGRATION-V2-02: vigencia de origen reportada por el SIE
  // (campo `Vigente` del contrato). null/undefined = aún no sincronizada.
  vigente?: boolean | null;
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

/**
 * Selección determinista del código institucional principal conforme al contrato
 * oficial de vigencia (SIE-ASSOCIATE-FULL-MIGRATION-V2-02).
 *
 * - `Vigente` es el dato oficial de origen; se persiste como `vigente` en el
 *   registro. La selección del principal es **derivada**, no persistida.
 * - Si ningún registro tiene `vigente` informado (null/undefined, ventana previa
 *   al backfill), se conserva la selección legacy (`selectCurrentInstitutionalCode`).
 * - Un único código con `vigente === true` → ese es el principal.
 * - Varios con `vigente === true` → el numéricamente mayor (contrato oficial); los
 *   demás se preservan como históricos y se registran como excepción institucional.
 * - Ninguno con `vigente === true` → `null` (no se promueve un histórico a vigente).
 *
 * Los ceros a la izquierda se conservan: la comparación es numérica solo para el
 * desempate, y se devuelve siempre el código original con su padding.
 */
export function selectPrincipalInstitutionalCode(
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

  const hasVigenteData = [...unique.values()].some((record) => record.vigente !== undefined && record.vigente !== null);
  if (!hasVigenteData) {
    return selectCurrentInstitutionalCode([...unique.values()]);
  }

  const vigentes = [...unique.values()].filter((record) => record.vigente === true);
  if (vigentes.length === 0) return null;
  if (vigentes.length === 1) return normalizeInstitutionalCode(vigentes[0]?.externalCode);

  const codes = vigentes
    .map((record) => normalizeInstitutionalCode(record.externalCode))
    .filter((code): code is string => code !== null);
  return codes.sort((a, b) => Number(b) - Number(a))[0] ?? null;
}

/**
 * Devuelve los códigos con `vigente === true` cuando hay más de uno para la misma
 * identidad (excepción multi-vigente que requiere revisión institucional).
 */
export function detectMultipleVigenteCodes(
  records: readonly InstitutionalCodeRecord[] | null | undefined,
): string[] {
  const valid = (records ?? []).filter((record) => {
    if (record.linkStatus && record.linkStatus !== "LINKED") return false;
    return isValidInstitutionalCode(record.externalCode) && record.vigente === true;
  });
  const codes = [...new Set(valid.map((record) => normalizeInstitutionalCode(record.externalCode)).filter((code): code is string => code !== null))];
  return codes.length > 1 ? codes : [];
}
