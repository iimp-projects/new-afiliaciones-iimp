import type { TransformedFicha } from "../legacy/transform";

/**
 * Selects the snapshot that represents a Person's current state.
 *
 * The application lifecycle updates Person from the newly submitted
 * application. Legacy `fechareg` is the only equivalent application-event
 * timestamp available to the migration. A legacy record number is used only
 * as a stable tie-breaker or when that timestamp is absent; it is never used
 * as a proxy for time when both timestamps exist.
 */
export function selectCurrentPersonSnapshot(snapshots: readonly TransformedFicha[]): TransformedFicha {
  if (snapshots.length === 0) throw new Error("No se puede seleccionar current state sin snapshots.");

  return [...snapshots].sort(compareCurrentStateSnapshots).at(-1)!;
}

export function compareCurrentStateSnapshots(a: TransformedFicha, b: TransformedFicha): number {
  const aTime = applicationTime(a);
  const bTime = applicationTime(b);
  if (aTime !== null && bTime !== null && aTime !== bTime) return aTime - bTime;
  if (aTime !== null && bTime === null) return 1;
  if (aTime === null && bTime !== null) return -1;

  const byLegacyRecord = legacyRecordNumber(a) - legacyRecordNumber(b);
  if (byLegacyRecord !== 0) return byLegacyRecord;
  return a.application.trackingCode.localeCompare(b.application.trackingCode);
}

function applicationTime(snapshot: TransformedFicha): number | null {
  const value = snapshot.application.submittedAt ?? snapshot.application.createdAt;
  if (!value || Number.isNaN(value.getTime())) return null;
  return value.getTime();
}

function legacyRecordNumber(snapshot: TransformedFicha): number {
  const match = /^LEGACY-(\d+)$/.exec(snapshot.application.trackingCode);
  return match ? Number(match[1]) : -1;
}
