/**
 * Reconciliación documental pura y determinista.
 *
 * Categoriza las referencias de archivos del legacy contra el inventario S3 y
 * contra el conjunto que se adjuntará (agregación por grupo), garantizando:
 *
 *   references == attachable + missing + invalid + manualReview + validSkipped
 */

import type { DocumentReconciliation } from "./reconciliation";
import { isValidDocumentReference } from "../legacy/transformations";

export interface DocumentCategorizationInput {
  /** Nombres de archivo únicos referenciados por TODAS las fichas legacy. */
  references: string[];
  /** Basenames (minúsculas) presentes en S3. */
  s3Keys: ReadonlySet<string>;
}

export function categorizeDocuments(input: DocumentCategorizationInput): DocumentReconciliation {
  const invalid: string[] = [];
  const valid = new Set<string>();

  for (const name of input.references) {
    if (!isValidDocumentReference(name)) invalid.push(name);
    else valid.add(name.toLowerCase());
  }

  const missing: string[] = [];
  let attachable = 0;
  for (const name of valid) {
    if (input.s3Keys.has(name)) attachable += 1;
    else missing.push(name);
  }

  return {
    references: input.references.length,
    attachable,
    missing: missing.length,
    invalid: invalid.length,
    manualReview: 0,
    validSkipped: 0,
  };
}
