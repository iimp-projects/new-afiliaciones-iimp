/**
 * R22.8 — Fingerprint determinista del snapshot SOURCE.
 *
 * No expone PII. Cambia si cambia la cantidad de filas o el contenido relevante
 * para la migración. No se basa únicamente en COUNT(*).
 */

import { createHash } from "node:crypto";

export interface SnapshotFingerprintRow {
  fichnro: number;
  nrodoc: string | null;
  modalidad: string | null;
  estado: string | null;
  tipodoc: string | null;
  fechareg: string | null;
}

export const FINGERPRINT_ALGORITHM = "sha256";

/** Hash determinista sobre la secuencia ordenada de filas relevantes. */
export function computeSnapshotFingerprint(rows: SnapshotFingerprintRow[]): string {
  const canonical = rows
    .map((r) => [
      r.fichnro,
      (r.nrodoc ?? "").trim(),
      r.modalidad ?? "",
      r.estado ?? "",
      r.tipodoc ?? "",
      r.fechareg ?? "",
    ].join("|"))
    .join("\n");
  return createHash("sha256").update(canonical).digest("hex");
}
