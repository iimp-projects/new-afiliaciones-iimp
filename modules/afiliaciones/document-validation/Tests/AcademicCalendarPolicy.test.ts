import { describe, expect, it } from "vitest";
import {
  evaluateAcademicPeriod,
  evaluateDocumentEmissionDate,
  formatAcademicPeriod,
  parseAcademicPeriod,
  parseDocumentDate,
  resolveCurrentAcademicPeriod,
} from "../Services/AcademicCalendarPolicy";

describe("AcademicCalendarPolicy", () => {
  it("interpreta periodos con guion, espacio y texto académico", () => {
    expect(parseAcademicPeriod("2022-II")).toEqual({ year: 2022, term: 2 });
    expect(parseAcademicPeriod("2022-2")).toEqual({ year: 2022, term: 2 });
    expect(parseAcademicPeriod("Semestre Académico 2026-I")).toEqual({ year: 2026, term: 1 });
  });

  it("no interpreta un año suelto como periodo", () => {
    expect(parseAcademicPeriod("2022")).toBeNull();
    expect(parseAcademicPeriod("periodo anual 2022")).toBeNull();
    expect(parseAcademicPeriod(null)).toBeNull();
  });

  it("respeta el override institucional", () => {
    const reference = new Date("2026-11-16T12:00:00.000Z");
    expect(resolveCurrentAcademicPeriod(reference, "2026-I")).toEqual({ year: 2026, term: 1 });
  });

  it("usa el calendario peruano por defecto", () => {
    expect(resolveCurrentAcademicPeriod(new Date("2026-11-16T12:00:00.000Z"))).toEqual({ year: 2026, term: 2 });
    expect(resolveCurrentAcademicPeriod(new Date("2026-05-16T12:00:00.000Z"))).toEqual({ year: 2026, term: 1 });
    expect(resolveCurrentAcademicPeriod(new Date("2026-01-16T12:00:00.000Z"))).toEqual({ year: 2025, term: 2 });
  });

  it("acepta el periodo actual y el anterior dentro de la tolerancia", () => {
    const policy = { currentPeriod: { year: 2026, term: 2 } as const, maxPreviousSemesters: 1 };
    expect(evaluateAcademicPeriod({ year: 2026, term: 2 }, policy)).toBe("VALID");
    expect(evaluateAcademicPeriod({ year: 2026, term: 1 }, policy)).toBe("VALID");
    expect(evaluateAcademicPeriod({ year: 2025, term: 2 }, policy)).toBe("EXPIRED");
    expect(evaluateAcademicPeriod({ year: 2027, term: 1 }, policy)).toBe("FUTURE");
    expect(evaluateAcademicPeriod(null, policy)).toBe("UNKNOWN");
  });

  it("formatea el periodo de forma estable", () => {
    expect(formatAcademicPeriod({ year: 2026, term: 1 })).toBe("2026-I");
    expect(formatAcademicPeriod({ year: 2026, term: 2 })).toBe("2026-II");
  });

  it("interpreta fechas de emisión habituales sin inventar datos", () => {
    expect(parseDocumentDate("24/11/2026")).toEqual({ year: 2026, month: 11, day: 24 });
    expect(parseDocumentDate("24-11-2026")).toEqual({ year: 2026, month: 11, day: 24 });
    expect(parseDocumentDate("2026-11-24")).toEqual({ year: 2026, month: 11, day: 24 });
    expect(parseDocumentDate("24 de noviembre de 2026")).toEqual({ year: 2026, month: 11, day: 24 });
    expect(parseDocumentDate("fecha no disponible")).toBeNull();
  });

  it("evalúa la ventana de vigencia documental de 90 días por defecto", () => {
    const policy = {
      currentPeriod: { year: 2026, term: 2 } as const,
      maxPreviousSemesters: 1,
      referenceDate: new Date("2026-12-21T12:00:00.000Z"),
    };
    expect(evaluateDocumentEmissionDate("24/11/2026", policy)).toEqual({
      verdict: "RECENT",
      daysSinceEmission: 27,
    });
    expect(evaluateDocumentEmissionDate("22/09/2026", policy)).toEqual({
      verdict: "RECENT",
      daysSinceEmission: 90,
    });
    expect(evaluateDocumentEmissionDate("21/09/2026", policy)).toEqual({
      verdict: "STALE",
      daysSinceEmission: 91,
    });
    expect(evaluateDocumentEmissionDate("24/11/2027", policy).verdict).toBe("FUTURE");
    expect(evaluateDocumentEmissionDate(null, policy).verdict).toBe("UNKNOWN");
  });

  it("soporta cambios de año y fechas ambiguas sin inventar datos", () => {
    const policy = {
      currentPeriod: { year: 2025, term: 2 } as const,
      maxPreviousSemesters: 1,
      referenceDate: new Date("2026-01-10T12:00:00.000Z"),
    };
    expect(evaluateDocumentEmissionDate("15/12/2025", policy)).toEqual({
      verdict: "RECENT",
      daysSinceEmission: 26,
    });
    expect(parseDocumentDate("31/02/2026")).toBeNull();
    expect(parseDocumentDate("fecha ilegible")).toBeNull();
    expect(evaluateDocumentEmissionDate("fecha ilegible", policy).verdict).toBe("UNKNOWN");
  });
});
