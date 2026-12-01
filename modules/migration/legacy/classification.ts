/**
 * R12/R16 — Clasificación pura de avales históricos y de posibles falsas fusiones.
 *
 * Estas funciones no consultan la BD: reciben la evidencia resuelta y devuelven
 * una clasificación determinista. Las consultas READ-ONLY que alimentan estas
 * funciones se ejecutan por separado en el precheck/análisis.
 */

import type { LegacyFicha } from "./types";

// ---------------------------------------------------------------------------
// R12 — Avales
// ---------------------------------------------------------------------------

export type SponsorMatchClass =
  | "SPONSOR_MATCH_ACTIVE_AFFILIATE"
  | "SPONSOR_MATCH_INACTIVE_AFFILIATE"
  | "SPONSOR_PERSON_ONLY"
  | "SPONSOR_NOT_FOUND"
  | "SPONSOR_INVALID_IDENTIFIER";

export interface SponsorTargetLookup {
  activeAffiliate: boolean;
  inactiveAffiliate: boolean;
  personExists: boolean;
}

export function classifySponsor(dni: string | null | undefined, lookup: SponsorTargetLookup): SponsorMatchClass {
  const trimmed = dni ? dni.trim() : "";
  if (!trimmed || !/^\d{8}$/.test(trimmed)) return "SPONSOR_INVALID_IDENTIFIER";
  if (lookup.activeAffiliate) return "SPONSOR_MATCH_ACTIVE_AFFILIATE";
  if (lookup.inactiveAffiliate) return "SPONSOR_MATCH_INACTIVE_AFFILIATE";
  if (lookup.personExists) return "SPONSOR_PERSON_ONLY";
  return "SPONSOR_NOT_FOUND";
}

// ---------------------------------------------------------------------------
// R16 — False merges
// ---------------------------------------------------------------------------

export type FalseMergeClass =
  | "EXACT_IDENTITY_STRONG_MATCH"
  | "LIKELY_SAME_PERSON"
  | "AMBIGUOUS"
  | "LIKELY_DIFFERENT_PERSON";

const norm = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();

function same(a: string | null | undefined, b: string | null | undefined): boolean {
  const na = norm(a);
  const nb = norm(b);
  if (!na && !nb) return true;
  return na === nb;
}

export function classifyFalseMergeGroup(fichas: LegacyFicha[]): FalseMergeClass {
  if (fichas.length <= 1) return "EXACT_IDENTITY_STRONG_MATCH";

  const canonical = fichas[fichas.length - 1];
  const others = fichas.slice(0, -1);

  let nameTypos = 0;
  let emailMatch = 0;
  let phoneMatch = 0;
  let academicMatch = 0;
  let conflicting = 0;

  for (const other of others) {
    const nameDiffers = !same(other.nombre, canonical.nombre) || !same(other.apellido, canonical.apellido);
    if (nameDiffers) nameTypos += 1;

    if (other.correo && canonical.correo && same(other.correo, canonical.correo)) emailMatch += 1;
    else if ((other.correo ?? "") && (canonical.correo ?? "") && !same(other.correo, canonical.correo)) conflicting += 1;

    if (other.celular && canonical.celular && same(other.celular, canonical.celular)) phoneMatch += 1;
    else if ((other.celular ?? "") && (canonical.celular ?? "") && !same(other.celular, canonical.celular)) conflicting += 1;

    const otherUni = other.nomuni || other.univ;
    const canonUni = canonical.nomuni || canonical.univ;
    if (otherUni && canonUni && same(otherUni, canonUni)) academicMatch += 1;
    else if ((otherUni ?? "") && (canonUni ?? "") && !same(otherUni, canonUni)) conflicting += 1;

    const otherDate = other.fechanac ? new Date(other.fechanac).toISOString() : null;
    const canonDate = canonical.fechanac ? new Date(canonical.fechanac).toISOString() : null;
    if (otherDate && canonDate && otherDate !== canonDate) conflicting += 1;
  }

  const stableMatches = emailMatch + phoneMatch + academicMatch;
  const hasNameConflict = nameTypos > 0;
  const hasStableConflict = conflicting > 0;

  if (!hasNameConflict && !hasStableConflict) return "EXACT_IDENTITY_STRONG_MATCH";
  if (hasStableConflict) return "LIKELY_DIFFERENT_PERSON";
  if (stableMatches >= 2 && hasNameConflict) return "LIKELY_SAME_PERSON";
  return "AMBIGUOUS";
}

// ---------------------------------------------------------------------------
// R18 — Reclasificación de identidad (anchors vs atributos mutables)
// ---------------------------------------------------------------------------

export type IdentityClass =
  | "SAME_IDENTITY_EVOLUTION"
  | "SAME_IDENTITY_NAME_VARIATION"
  | "AMBIGUOUS_IDENTITY"
  | "STRONG_IDENTITY_CONFLICT";

function normDate(v: Date | string | null | undefined): string | null {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

function nameTokens(ficha: LegacyFicha): Set<string> {
  const parts = [ficha.nombre, ficha.apellido, ficha.apellidom]
    .map((p) => norm(p))
    .filter(Boolean)
    .flatMap((p) => p.split(/\s+/));
  return new Set(parts.filter((t) => t.length >= 2));
}

function hasTokenOverlap(a: Set<string>, b: Set<string>): boolean {
  for (const t of a) if (b.has(t)) return true;
  return false;
}

/**
 * Reclasifica un grupo multi-ficha distinguiendo anclas de identidad (tipo
 * documento, fecha de nacimiento, género) de atributos mutables (email, teléfono,
 * universidad, empleo). Un conflicto de identidad requiere evidencia fuerte.
 */
export function classifyIdentityGroup(fichas: LegacyFicha[]): IdentityClass {
  const canonical = fichas[fichas.length - 1];
  const others = fichas.slice(0, -1);
  const canonTokens = nameTokens(canonical);

  let birthDateConflict = false;
  let docTypeConflict = false;
  let genderConflict = false;
  let nameVariation = false;
  let nameCompletelyDifferent = false;

  for (const other of others) {
    const oDate = normDate(other.fechanac);
    const cDate = normDate(canonical.fechanac);
    if (oDate && cDate && oDate !== cDate) birthDateConflict = true;

    if (other.tipodoc && canonical.tipodoc && norm(other.tipodoc) !== norm(canonical.tipodoc)) docTypeConflict = true;
    if (other.genero && canonical.genero && norm(other.genero) !== norm(canonical.genero)) genderConflict = true;

    const otherTokens = nameTokens(other);
    if (otherTokens.size > 0 && canonTokens.size > 0) {
      if (!hasTokenOverlap(otherTokens, canonTokens)) nameCompletelyDifferent = true;
      else if ([...otherTokens].some((t) => !canonTokens.has(t)) || [...canonTokens].some((t) => !otherTokens.has(t))) nameVariation = true;
    }
  }

  if (birthDateConflict || docTypeConflict) return "STRONG_IDENTITY_CONFLICT";
  if (nameCompletelyDifferent && genderConflict) return "STRONG_IDENTITY_CONFLICT";
  if (nameCompletelyDifferent) return "AMBIGUOUS_IDENTITY";
  if (nameVariation) return "SAME_IDENTITY_NAME_VARIATION";
  return "SAME_IDENTITY_EVOLUTION";
}

/**
 * R22.1 — Decide si un grupo puede continuar con la deduplicación normal o debe
 * pasar a QUARANTINE (identidad no resuelta). QUARANTINE no es SKIPPED/DROPPED:
 * los registros quedan contabilizados y preservados para resolución humana.
 */
export function classifyGroupForQuarantine(group: LegacyFicha[]): "MIGRATABLE" | "QUARANTINE" {
  const cls = classifyIdentityGroup(group);
  if (cls === "STRONG_IDENTITY_CONFLICT" || cls === "AMBIGUOUS_IDENTITY") return "QUARANTINE";
  return "MIGRATABLE";
}
