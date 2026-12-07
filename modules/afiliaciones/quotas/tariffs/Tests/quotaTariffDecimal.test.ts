import { describe, expect, it } from "vitest";
import {
  compareDecimals,
  isNegativeDecimal,
  isPositiveDecimal,
  isZeroDecimal,
  normalizeDecimalString,
} from "../Services/quotaTariffDecimal";

describe("quotaTariffDecimal", () => {
  it("normaliza a 4 decimales sin float", () => {
    expect(normalizeDecimalString("150")).toBe("150.0000");
    expect(normalizeDecimalString("150.5")).toBe("150.5000");
    expect(normalizeDecimalString("0")).toBe("0.0000");
    expect(normalizeDecimalString("-5.25")).toBe("-5.2500");
  });

  it("distingue NULL de cero", () => {
    expect(normalizeDecimalString(null)).toBeNull();
    expect(normalizeDecimalString("")).toBeNull();
    expect(normalizeDecimalString("NULL")).toBeNull();
    expect(normalizeDecimalString("0")).not.toBeNull();
  });

  it("rechaza precisión no soportada y texto", () => {
    expect(normalizeDecimalString("1.23456")).toBeNull();
    expect(normalizeDecimalString("abc")).toBeNull();
  });

  it("compara y clasifica sin float", () => {
    expect(compareDecimals("150.0000", "150.0000")).toBe(0);
    expect(compareDecimals("75.0000", "150.0000")).toBeLessThan(0);
    expect(compareDecimals("200.0000", "150.0000")).toBeGreaterThan(0);
    expect(isZeroDecimal("0.0000")).toBe(true);
    expect(isPositiveDecimal("0.0001")).toBe(true);
    expect(isNegativeDecimal("-0.0001")).toBe(true);
  });
});
