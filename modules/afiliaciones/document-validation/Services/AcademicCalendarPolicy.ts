export interface AcademicPeriod {
  readonly year: number;
  readonly term: 1 | 2;
}

export interface AcademicValidityPolicy {
  readonly currentPeriod: AcademicPeriod;
  readonly maxPreviousSemesters: number;
  readonly maxDocumentAgeDays?: number;
  readonly referenceDate?: Date;
}

export type AcademicPeriodVerdict = "VALID" | "EXPIRED" | "FUTURE" | "UNKNOWN";

export type DocumentDateVerdict = "RECENT" | "STALE" | "FUTURE" | "UNKNOWN";

export const DEFAULT_MAX_DOCUMENT_AGE_DAYS = 90;

export interface DocumentDateEvaluation {
  readonly verdict: DocumentDateVerdict;
  readonly daysSinceEmission: number | null;
}

export interface CalendarDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

const SPANISH_MONTHS: Readonly<Record<string, number>> = {
  ENERO: 1,
  FEBRERO: 2,
  MARZO: 3,
  ABRIL: 4,
  MAYO: 5,
  JUNIO: 6,
  JULIO: 7,
  AGOSTO: 8,
  SETIEMBRE: 9,
  SEPTIEMBRE: 9,
  OCTUBRE: 10,
  NOVIEMBRE: 11,
  DICIEMBRE: 12,
};

function buildCalendarDate(year: number, month: number, day: number): CalendarDate | null {
  if (!Number.isInteger(year) || year < 1900 || year > 2200) return null;
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  if (!Number.isInteger(day) || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year
    || check.getUTCMonth() !== month - 1
    || check.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

/**
 * Interpreta fechas de emisión habituales en documentos académicos:
 * "24/11/2026", "24-11-2026", "2026-11-24", "24 de noviembre de 2026"
 * y variantes sin la preposición "de". No infiere fechas ausentes.
 */
export function parseDocumentDate(value: string | null | undefined): CalendarDate | null {
  if (!value) return null;
  const text = value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return null;

  const dmy = /(?:^|\b)(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})(?:\b|$)/.exec(text);
  if (dmy) {
    const rawYear = Number(dmy[3]);
    const year = dmy[3].length === 2 ? 2000 + rawYear : rawYear;
    return buildCalendarDate(year, Number(dmy[2]), Number(dmy[1]));
  }

  const ymd = /(?:^|\b)(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})(?:\b|$)/.exec(text);
  if (ymd) {
    return buildCalendarDate(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));
  }

  const textual = /(?:^|\b)(\d{1,2})\s+(?:DE\s+)?([A-Z]+)\s+(?:DE\s+)?(\d{4})(?:\b|$)/.exec(text);
  if (textual) {
    const month = SPANISH_MONTHS[textual[2]];
    if (month) return buildCalendarDate(Number(textual[3]), month, Number(textual[1]));
  }

  return null;
}

function limaCalendarDate(referenceDate: Date): CalendarDate {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Lima",
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(referenceDate);
  return {
    year: Number(parts.find((part) => part.type === "year")?.value),
    month: Number(parts.find((part) => part.type === "month")?.value),
    day: Number(parts.find((part) => part.type === "day")?.value),
  };
}

export function daysSinceDocumentEmission(
  emission: CalendarDate,
  referenceDate: Date,
): number {
  const reference = limaCalendarDate(referenceDate);
  const referenceUtc = Date.UTC(reference.year, reference.month - 1, reference.day);
  const emissionUtc = Date.UTC(emission.year, emission.month - 1, emission.day);
  return Math.floor((referenceUtc - emissionUtc) / (24 * 60 * 60 * 1000));
}

export function evaluateDocumentEmissionDate(
  value: string | null | undefined,
  policy: AcademicValidityPolicy,
): DocumentDateEvaluation {
  const parsed = parseDocumentDate(value);
  if (!parsed || !policy.referenceDate) {
    return { verdict: "UNKNOWN", daysSinceEmission: null };
  }
  const days = daysSinceDocumentEmission(parsed, policy.referenceDate);
  if (days < 0) return { verdict: "FUTURE", daysSinceEmission: days };
  const maxAgeDays = policy.maxDocumentAgeDays ?? DEFAULT_MAX_DOCUMENT_AGE_DAYS;
  if (days > maxAgeDays) return { verdict: "STALE", daysSinceEmission: days };
  return { verdict: "RECENT", daysSinceEmission: days };
}

function normalizePeriodText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

function termFromToken(token: string | undefined): 1 | 2 | null {
  if (!token) return null;
  if (/^(I|1|0?1|PRIMER|PRIMERO)$/.test(token)) return 1;
  if (/^(II|2|0?2|SEGUNDO)$/.test(token)) return 2;
  return null;
}

/**
 * Interpreta periodos como "2022-II", "2022-2", "2022 II" o
 * "Semestre Académico 2022-II". Un año sin semestre (por ejemplo "2022") no
 * permite acreditar vigencia y devuelve `null`.
 */
export function parseAcademicPeriod(value: string | null | undefined): AcademicPeriod | null {
  if (!value) return null;
  const text = normalizePeriodText(value);
  if (!text || /\bANUAL\b/.test(text)) return null;

  const yearMatch = /\b(19|20)\d{2}\b/.exec(text);
  if (!yearMatch) return null;
  const year = Number(yearMatch[0]);

  const afterYear = text.slice((yearMatch.index ?? 0) + yearMatch[0].length);
  const termMatch = afterYear.match(/(?:^|[\s\-/])(II|I|2|1)(?=$|[\s\-/.,;])/);
  const term = termFromToken(termMatch?.[1]);
  if (!term) return null;

  return { year, term };
}

/**
 * Calendario académico configurable. Sin override explícito, asume el
 * calendario peruano habitual: semestre I de marzo a julio y semestre II de
 * agosto a diciembre; enero-febrero conserva el semestre II del año anterior.
 * `DOCUMENT_AI_CURRENT_PERIOD` permite fijar el periodo institucional cuando
 * el calendario de una universidad difiere.
 */
function limaYearMonth(referenceDate: Date): { year: number; month: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Lima",
    year: "numeric",
    month: "numeric",
  }).formatToParts(referenceDate);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  return { year, month };
}

export function resolveCurrentAcademicPeriod(
  referenceDate: Date,
  override?: string | null,
): AcademicPeriod | null {
  const overridden = parseAcademicPeriod(override ?? null);
  if (overridden) return overridden;

  const { year, month } = limaYearMonth(referenceDate);
  if (month >= 3 && month <= 7) return { year, term: 1 };
  if (month >= 8 && month <= 12) return { year, term: 2 };
  return { year: year - 1, term: 2 };
}

export function academicPeriodIndex(period: AcademicPeriod): number {
  return period.year * 2 + (period.term - 1);
}

export function formatAcademicPeriod(period: AcademicPeriod): string {
  return `${period.year}-${period.term === 1 ? "I" : "II"}`;
}

export function evaluateAcademicPeriod(
  period: AcademicPeriod | null,
  policy: AcademicValidityPolicy,
): AcademicPeriodVerdict {
  if (!period) return "UNKNOWN";
  const difference = academicPeriodIndex(period) - academicPeriodIndex(policy.currentPeriod);
  if (difference === 0) return "VALID";
  if (difference > 0) return "FUTURE";
  if (difference >= -Math.max(0, policy.maxPreviousSemesters)) return "VALID";
  return "EXPIRED";
}
