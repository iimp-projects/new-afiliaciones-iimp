import { describe, expect, it } from "vitest";

import { computeSnapshotFingerprint, FINGERPRINT_ALGORITHM } from "./fingerprint";

const rows = [
  { fichnro: 1, nrodoc: "12345678", modalidad: "A", estado: "I", tipodoc: "DNI", fechareg: "2019-01-01" },
  { fichnro: 2, nrodoc: "87654321", modalidad: "E", estado: "P", tipodoc: "DNI", fechareg: "2020-01-01" },
];

describe("computeSnapshotFingerprint (R22.8)", () => {
  it("es determinista", () => {
    expect(computeSnapshotFingerprint(rows)).toBe(computeSnapshotFingerprint(rows));
  });

  it("cambia si cambia el contenido", () => {
    const modified = [...rows.slice(0, 1), { ...rows[1], estado: "I" }];
    expect(computeSnapshotFingerprint(modified)).not.toBe(computeSnapshotFingerprint(rows));
  });

  it("usa el algoritmo declarado", () => {
    expect(FINGERPRINT_ALGORITHM).toBe("sha256");
    expect(computeSnapshotFingerprint(rows)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("no expone PII (es un hash opaco)", () => {
    const fp = computeSnapshotFingerprint(rows);
    expect(fp).not.toContain("12345678");
  });
});
