import { describe, expect, it } from "vitest";

import { assertManifestTrackingUniqueness, newMigrationManifest } from "./manifest";

describe("MigrationManifest", () => {
  it("crea manifest vacío con runId", () => {
    const manifest = newMigrationManifest("run-1", "0.0.0", "fp");
    expect(manifest.runId).toBe("run-1");
    expect(manifest.records).toEqual([]);
  });

  it("detecta trackingCode duplicado", () => {
    const manifest = newMigrationManifest("run-1", "0.0.0", "fp");
    manifest.records.push(
      { legacyFicha: 1, canonicalFicha: 1, trackingCode: "LEGACY-1", applicationCode: "F-1", documents: [], childRecords: [], manualReviews: [], unrepresentableMetadata: [] },
      { legacyFicha: 2, canonicalFicha: 2, trackingCode: "LEGACY-1", applicationCode: "F-2", documents: [], childRecords: [], manualReviews: [], unrepresentableMetadata: [] },
    );
    expect(() => assertManifestTrackingUniqueness(manifest)).toThrow(/duplicado/);
  });

  it("no lanza si los trackingCode son únicos", () => {
    const manifest = newMigrationManifest("run-1", "0.0.0", "fp");
    manifest.records.push(
      { legacyFicha: 1, canonicalFicha: 1, trackingCode: "LEGACY-1", applicationCode: "F-1", documents: [], childRecords: [], manualReviews: [], unrepresentableMetadata: [] },
      { legacyFicha: 2, canonicalFicha: 2, trackingCode: "LEGACY-2", applicationCode: "F-2", documents: [], childRecords: [], manualReviews: [], unrepresentableMetadata: [] },
    );
    expect(() => assertManifestTrackingUniqueness(manifest)).not.toThrow();
  });
});
