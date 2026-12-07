import { describe, expect, it } from "vitest";
import { normalizeLegacyTariffs } from "../Services/quotaTariffNormalizer";
import type { LegacyTariffRow } from "../Models/QuotaTariff";

function row(overrides: Partial<LegacyTariffRow> = {}): LegacyTariffRow {
  return {
    year: 2026,
    amountActivo: "150.0000",
    currencyActivo: "S/.",
    amountColaborador: "75.0000",
    currencyColaborador: "S/.",
    amountEstudiante: "0.0000",
    currencyEstudiante: "S/.",
    amountEg: "0.0000",
    currencyEg: "S/.",
    ...overrides,
  };
}

describe("normalizeLegacyTariffs", () => {
  it("mapea Activo, Colaborador, Estudiante y EG", () => {
    const result = normalizeLegacyTariffs([row()]);
    expect(result.annualConfigurations).toBe(1);
    expect(result.variantsPresent).toBe(4);
    expect(result.tariffs).toHaveLength(4);
    expect(result.tariffs.find((item) => item.variant === "STANDARD")?.amount).toBe("150.0000");
    expect(result.tariffs.find((item) => item.variant === "COLLABORATOR")?.amount).toBe("75.0000");
    expect(result.tariffs.find((item) => item.variant === "STUDENT")?.amount).toBe("0.0000");
    expect(result.tariffs.find((item) => item.membershipCategory === "EG")?.status).toBe("INERT");
    expect(result.tariffs.every((item) => item.currency === "PEN")).toBe(true);
  });

  it("colaborador NULL es ausente, no tarifa gratuita", () => {
    const result = normalizeLegacyTariffs([row({ amountColaborador: null, currencyColaborador: null })]);
    expect(result.tariffs.some((item) => item.variant === "COLLABORATOR")).toBe(false);
    expect(result.tariffs).toHaveLength(3);
    expect(result.issues.some((issue) => issue.code === "MISSING_AMOUNT")).toBe(false);
  });

  it("colaborador en cero se interpreta como ausente y deja nota", () => {
    const result = normalizeLegacyTariffs([row({ amountColaborador: "0.0000" })]);
    expect(result.tariffs.some((item) => item.variant === "COLLABORATOR")).toBe(false);
    expect(result.issues.some((issue) => issue.code === "COLLABORATOR_ZERO_ABSENT" && issue.severity === "INFO")).toBe(true);
  });

  it("estudiante en cero es válido", () => {
    const result = normalizeLegacyTariffs([row({ amountEstudiante: "0.0000" })]);
    const student = result.tariffs.find((item) => item.variant === "STUDENT");
    expect(student?.amount).toBe("0.0000");
    expect(student?.status).toBe("ACTIVE");
  });

  it("EG en cero se conserva inerte, no como exoneración", () => {
    const result = normalizeLegacyTariffs([row({ amountEg: "0.0000" })]);
    const eg = result.tariffs.find((item) => item.membershipCategory === "EG");
    expect(eg?.amount).toBe("0.0000");
    expect(eg?.status).toBe("INERT");
  });

  it("rechaza colaborador mayor que Activo", () => {
    const result = normalizeLegacyTariffs([row({ amountColaborador: "200.0000" })]);
    expect(result.tariffs.some((item) => item.variant === "COLLABORATOR")).toBe(false);
    expect(result.issues.some((issue) => issue.code === "COLLABORATOR_GT_ACTIVO")).toBe(true);
  });

  it("rechaza Activo en cero o negativo", () => {
    expect(normalizeLegacyTariffs([row({ amountActivo: "0.0000" })]).tariffs.some((item) => item.variant === "STANDARD")).toBe(false);
    expect(normalizeLegacyTariffs([row({ amountActivo: "-1.0000" })]).issues.some((issue) => issue.code === "INVALID_AMOUNT")).toBe(true);
  });

  it("rechaza moneda inválida sin importar como tarifa operativa", () => {
    const result = normalizeLegacyTariffs([row({ currencyActivo: "EUR", amountActivo: "150.0000" })]);
    expect(result.tariffs.some((item) => item.variant === "STANDARD")).toBe(false);
    expect(result.issues.some((issue) => issue.code === "INVALID_CURRENCY")).toBe(true);
  });

  it("rechaza año inválido", () => {
    const result = normalizeLegacyTariffs([row({ year: 1800 })]);
    expect(result.tariffs).toHaveLength(0);
    expect(result.issues.some((issue) => issue.code === "INVALID_YEAR")).toBe(true);
  });

  it("detecta claves duplicadas sin aplicar deduplicación destructiva", () => {
    const result = normalizeLegacyTariffs([row(), row()]);
    expect(result.tariffs).toHaveLength(4);
    expect(result.issues.some((issue) => issue.code === "DUPLICATE_SOURCE_KEY")).toBe(true);
  });

  it("calcula el total esperado para una configuración real de 29 años", () => {
    const rows = Array.from({ length: 29 }, (_, index) => row({ year: 1999 + index }));
    const result = normalizeLegacyTariffs(rows);
    expect(result.annualConfigurations).toBe(29);
    expect(result.variantsPresent).toBe(116);
    expect(result.tariffs).toHaveLength(116);
  });
});
