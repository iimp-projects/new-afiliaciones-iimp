import { describe, expect, it } from "vitest";
import type { SieFinancialQuota, SieFinancialQuotaState } from "@/modules/afiliaciones/associates-integration/Models/AssociateIntegration";
import { QuotaNormalizer } from "../Services/QuotaNormalizer";

const person = { documentType: "DNI", documentNumber: "12345678", institutionalCode: "00205" };

function quota(overrides: Partial<SieFinancialQuota> = {}): SieFinancialQuota {
  return {
    orgCod: "001",
    socCod: "00205",
    socPagIte: 1,
    tipoLineaOriginal: "C",
    numeroCuotaFuncional: 1,
    estadoAsociado: "V",
    codigoPersona: "P1",
    importeOriginal: "50",
    importeAbonado: "50",
    saldoPendiente: "0",
    monedaOriginal: "US$",
    monedaNormalizada: "USD",
    estadoFinanciero: "PAGADA",
    anio: 2024,
    periodoInicio: "2024-01-01",
    periodoFin: "2024-12-31",
    periodoInicioOriginal: "2024-01-01",
    periodoFinOriginal: "2024-12-31",
    fechaEmision: null,
    fechaEmisionOriginal: "1753-01-01",
    estadoContable: "PENDIENTE",
    documentoTipo: null,
    documentoSerie: null,
    documentoNumero: null,
    documentoFecha: null,
    documentoFechaOriginal: "1753-01-01",
    fechaPago: null,
    fechaPagoOriginal: "1753-01-01",
    referenciasServiciosContables: [],
    estadoLegacy: null,
    saldoConsistente: true,
    periodoValido: true,
    importesConocidos: true,
    indicadoresCalidadFinanciera: [],
    clasificacionDatosDesconocidos: null,
    ...overrides,
  };
}

function state(cuotas: SieFinancialQuota[], codigo = "00205"): SieFinancialQuotaState {
  return {
    status: true,
    orgCod: "001",
    socCod: codigo,
    estadoAsociado: "V",
    codigoPersona: "P1",
    sistemaOrigen: "SIE",
    versionContrato: "v2",
    fechaConsulta: "2026-12-03T00:00:00Z",
    cuotas,
  };
}

describe("QuotaNormalizer.normalizeFinancial", () => {
  it("mapea identidad legacy, importes, periodo y estado financiero", () => {
    const result = new QuotaNormalizer().normalizeFinancial(state([quota()]), person, { enrichedAt: new Date("2026-12-03T00:00:00Z") });
    expect(result).toHaveLength(1);
    const row = result[0];
    expect(row.financial?.legacyKey).toBe("SIE|001|00205|1");
    expect(row.sourceKey).toContain("|CUOTA|2024|1");
    expect(row.financial?.fallbackSourceKey).toBe(row.sourceKey);
    expect(row.amount).toBe("50.00");
    expect(row.financial?.originalAmount).toBe("50.0000");
    expect(row.financial?.paidAmount).toBe("50.0000");
    expect(row.financial?.balanceAmount).toBe("0.0000");
    expect(row.financial?.financialStatus).toBe("PAGADA");
    expect(row.financial?.currencyNormalized).toBe("USD");
    expect(row.financial?.periodStart).toBe("2024-01-01");
    expect(row.financial?.periodEnd).toBe("2024-12-31");
    expect(row.membershipType).toBe("Vitalicio");
    expect(row.financial?.contractVersion).toBe("v2");
  });

  it("usa la clave legacy para lineas no-C y conserva el fallback v1", () => {
    const result = new QuotaNormalizer().normalizeFinancial(state([quota({ tipoLineaOriginal: "I", numeroCuotaFuncional: null, importeOriginal: "0", importeAbonado: "0", saldoPendiente: "0", estadoFinanciero: "DESCONOCIDA", periodoInicio: null, periodoFin: null })]), person);
    expect(result[0].sourceKey).toBe("SIE|001|00205|1");
    expect(result[0].financial?.fallbackSourceKey).toContain("|INSCRIPCION|INSCRIPCION");
    expect(result[0].concept).toBe("INSCRIPCION");
    expect(result[0].quotaNumber).toBeNull();
  });

  it("no convierte importes desconocidos en cero", () => {
    const result = new QuotaNormalizer().normalizeFinancial(state([quota({ importeOriginal: null, importeAbonado: null, saldoPendiente: null, estadoFinanciero: "DESCONOCIDA", importesConocidos: false })]), person);
    expect(result[0].financial?.originalAmount).toBeNull();
    expect(result[0].financial?.paidAmount).toBeNull();
    expect(result[0].financial?.balanceAmount).toBeNull();
    expect(result[0].financial?.financialStatus).toBe("DESCONOCIDA");
    expect(result[0].financial?.indicadores).toContain("AMOUNT_UNKNOWN");
    expect(result[0].financial?.indicadores).toContain("PAID_OR_BALANCE_UNKNOWN");
  });

  it("conserva cero conocido y distingue moneda invalida", () => {
    const result = new QuotaNormalizer().normalizeFinancial(state([quota({ importeOriginal: "0", importeAbonado: "0", saldoPendiente: "0", estadoFinanciero: "DESCONOCIDA", monedaOriginal: "EUR", monedaNormalizada: null })]), person);
    expect(result[0].financial?.originalAmount).toBe("0.0000");
    expect(result[0].financial?.currencyNormalized).toBeNull();
    expect(result[0].financial?.indicadores).toContain("INVALID_CURRENCY");
  });

  it("mantiene distinctas claves legacy para distintos SocCod", () => {
    const a = new QuotaNormalizer().normalizeFinancial(state([quota({ socCod: "00205" })], "00205"), person);
    const b = new QuotaNormalizer().normalizeFinancial(state([quota({ socCod: "00342", numeroCuotaFuncional: 1 })], "00342"), { ...person, institutionalCode: "00342" });
    expect(a[0].financial?.legacyKey).toBe("SIE|001|00205|1");
    expect(b[0].financial?.legacyKey).toBe("SIE|001|00342|1");
    expect(a[0].financial?.legacyKey).not.toBe(b[0].financial?.legacyKey);
  });

  it("rechaza un SocCod de respuesta que no corresponde", () => {
    expect(() => new QuotaNormalizer().normalizeFinancial(state([quota({ socCod: "00342" })], "00205"), person)).toThrow();
  });
});
