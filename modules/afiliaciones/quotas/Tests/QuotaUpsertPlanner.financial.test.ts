import { describe, expect, it } from "vitest";
import { planQuotaUpsert } from "../Services/QuotaUpsertPlanner";

describe("planQuotaUpsert - compatibilidad v1/v2", () => {
  it("no degrada una cuota v2 con una respuesta v1", () => {
    expect(planQuotaUpsert({ sourcePayloadHash: "v2-hash", contractVersion: "v2" }, { sourcePayloadHash: "v1-hash" })).toBe("UNCHANGED");
  });

  it("mantiene idempotencia v2 con el mismo payload", () => {
    expect(planQuotaUpsert({ sourcePayloadHash: "v2-hash", contractVersion: "v2" }, { sourcePayloadHash: "v2-hash", financial: {} })).toBe("UNCHANGED");
  });

  it("actualiza una cuota v2 cuando cambia el payload financiero", () => {
    expect(planQuotaUpsert({ sourcePayloadHash: "v2-hash", contractVersion: "v2" }, { sourcePayloadHash: "v2-hash-2", financial: {} })).toBe("UPDATED");
  });

  it("mantiene el comportamiento v1 para registros v1", () => {
    expect(planQuotaUpsert({ sourcePayloadHash: "v1-hash", contractVersion: null }, { sourcePayloadHash: "v1-hash" })).toBe("UNCHANGED");
    expect(planQuotaUpsert({ sourcePayloadHash: "v1-hash", contractVersion: null }, { sourcePayloadHash: "v1-hash-2" })).toBe("UPDATED");
  });
});
