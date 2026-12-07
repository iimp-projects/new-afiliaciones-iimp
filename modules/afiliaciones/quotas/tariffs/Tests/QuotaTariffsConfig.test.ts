import { describe, expect, it } from "vitest";
import {
  assertQuotaTariffsEnabled,
  assertQuotaTariffsWriteEnabled,
  isQuotaTariffsEnabled,
  isQuotaTariffsWriteEnabled,
} from "../Config/QuotaTariffsConfig";

describe("QuotaTariffsConfig", () => {
  it("deshabilita por defecto", () => {
    expect(isQuotaTariffsEnabled({})).toBe(false);
    expect(isQuotaTariffsWriteEnabled({})).toBe(false);
  });

  it("acepta true y 1", () => {
    expect(isQuotaTariffsEnabled({ QUOTA_TARIFFS_ENABLED: "true" })).toBe(true);
    expect(isQuotaTariffsEnabled({ QUOTA_TARIFFS_ENABLED: "1" })).toBe(true);
  });

  it("acepta false y 0", () => {
    expect(isQuotaTariffsEnabled({ QUOTA_TARIFFS_ENABLED: "false" })).toBe(false);
    expect(isQuotaTariffsEnabled({ QUOTA_TARIFFS_ENABLED: "0" })).toBe(false);
  });

  it("trata valores inválidos como deshabilitados", () => {
    expect(isQuotaTariffsEnabled({ QUOTA_TARIFFS_ENABLED: "si" })).toBe(false);
  });

  it("assert falla si está deshabilitado", () => {
    expect(() => assertQuotaTariffsEnabled({})).toThrow();
    expect(() => assertQuotaTariffsWriteEnabled({ QUOTA_TARIFFS_ENABLED: "true", QUOTA_TARIFFS_WRITE_ENABLED: "false" })).toThrow();
    expect(() => assertQuotaTariffsWriteEnabled({ QUOTA_TARIFFS_ENABLED: "true", QUOTA_TARIFFS_WRITE_ENABLED: "true" })).not.toThrow();
  });
});
