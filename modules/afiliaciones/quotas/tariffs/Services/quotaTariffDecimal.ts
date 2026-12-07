const DECIMAL_PATTERN = /^(-?)(\d{1,12})(?:\.(\d{1,4}))?$/;

/**
 * Normaliza un decimal sin pasar por float. Devuelve 4 decimales o null si el
 * valor no es un decimal válido. No convierte null/vacío en cero.
 */
export function normalizeDecimalString(value: string | null | undefined): string | null {
  if (value == null) return null;
  const trimmed = value.trim();
  if (trimmed === "" || trimmed.toUpperCase() === "NULL") return null;
  const match = DECIMAL_PATTERN.exec(trimmed);
  if (!match) return null;
  const sign = match[1] === "-" ? "-" : "";
  const integer = match[2].replace(/^0+(?=\d)/, "");
  const fraction = (match[3] ?? "").padEnd(4, "0");
  const normalized = `${sign}${integer}.${fraction}`;
  return normalized === "-0.0000" ? "0.0000" : normalized;
}

/** Unidades mínimas (4 decimales) como BigInt, para comparar sin float. */
export function toMinorUnits(value: string): bigint {
  const normalized = normalizeDecimalString(value);
  if (normalized == null) throw new Error(`Decimal inválido: ${value}`);
  return BigInt(normalized.replace(".", ""));
}

export function compareDecimals(a: string, b: string): number {
  const left = toMinorUnits(a);
  const right = toMinorUnits(b);
  return left === right ? 0 : left > right ? 1 : -1;
}

export function isZeroDecimal(value: string): boolean {
  return toMinorUnits(value) === BigInt(0);
}

export function isPositiveDecimal(value: string): boolean {
  return toMinorUnits(value) > BigInt(0);
}

export function isNegativeDecimal(value: string): boolean {
  return toMinorUnits(value) < BigInt(0);
}

export function formatDecimal4(value: string | bigint): string {
  const normalized = typeof value === "bigint" ? value.toString() : value;
  return normalized;
}
