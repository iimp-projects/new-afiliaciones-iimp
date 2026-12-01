import { describe, expect, it } from "vitest";

import {
  assertFullyAccounted,
  summarize,
  unaccountedDocuments,
  unaccountedOf,
} from "./reconciliation";

describe("reconciliation", () => {
  it("detecta residuo no contabilizado", () => {
    const r = {
      sourceTotal: 100,
      migrated: 50,
      alreadyPresent: 20,
      validSkipped: 10,
      manualReview: 5,
      failed: 10,
    };
    expect(unaccountedOf(r)).toBe(5);
  });

  it("cuadra a cero cuando todos los registros están contabilizados", () => {
    const r = {
      sourceTotal: 100,
      migrated: 50,
      alreadyPresent: 20,
      validSkipped: 10,
      manualReview: 5,
      failed: 15,
    };
    expect(unaccountedOf(r)).toBe(0);
    expect(summarize(r).unaccounted).toBe(0);
  });

  it("assertFullyAccounted lanza ante residuo", () => {
    expect(() =>
      assertFullyAccounted({ sourceTotal: 10, migrated: 1, alreadyPresent: 0, validSkipped: 0, manualReview: 0, failed: 0 }, "fichas"),
    ).toThrow(/fichas/);
  });

  it("unaccountedDocuments cuadra las referencias documentales", () => {
    const d = { references: 100, attachable: 90, missing: 5, invalid: 2, manualReview: 1, validSkipped: 2 };
    expect(unaccountedDocuments(d)).toBe(0);
    const bad = { ...d, attachable: 80 };
    expect(unaccountedDocuments(bad)).toBe(10);
  });
});
