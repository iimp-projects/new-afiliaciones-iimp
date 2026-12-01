/**
 * R17 — Migration manifest y manifest de excepciones (provenance).
 *
 * El manifest permite demostrar qué registros creó la migración, sin depender
 * únicamente de `trackingCode = LEGACY-<fichnro>`. No contiene PII innecesaria
 * ni secretos/tokens/passwords.
 */

export interface MigrationManifestChild {
  entity: string;
  naturalKey: string;
}

export interface MigrationManifestRecord {
  legacyFicha: number;
  canonicalFicha: number;
  trackingCode: string;
  applicationCode: string;
  targetPersonId?: number;
  targetApplicationId?: number;
  documents: string[];
  childRecords: MigrationManifestChild[];
  manualReviews: string[];
  unrepresentableMetadata: Array<{ type: string; value: string | null }>;
}

export interface MigrationManifest {
  runId: string;
  sourceSnapshotFingerprint: string;
  engineVersion: string;
  timestamp: string;
  records: MigrationManifestRecord[];
}

export type ResolutionStatus = "PENDING" | "MANUAL_REVIEW" | "UNREPRESENTABLE" | "RESOLVED";

export interface MigrationException {
  type: string;
  legacyFicha: number;
  reasonCode: string;
  resolutionStatus: ResolutionStatus;
}

export interface MigrationReviewManifest {
  runId: string;
  generatedAt: string;
  exceptions: MigrationException[];
}

export function newMigrationManifest(runId: string, engineVersion: string, sourceSnapshotFingerprint: string): MigrationManifest {
  return {
    runId,
    sourceSnapshotFingerprint,
    engineVersion,
    timestamp: new Date().toISOString(),
    records: [],
  };
}

/** Verifica que el manifest no tenga claves de tracking duplicadas. */
export function assertManifestTrackingUniqueness(manifest: MigrationManifest): void {
  const seen = new Set<string>();
  for (const record of manifest.records) {
    if (seen.has(record.trackingCode)) {
      throw new Error(`trackingCode duplicado en manifest: ${record.trackingCode}`);
    }
    seen.add(record.trackingCode);
  }
}
