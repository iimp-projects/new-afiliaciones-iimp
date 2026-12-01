import type { SiePersonLookupConfig } from "../Config/SiePersonLookupConfig";
import type {
  InstitutionalPersonLookupResult,
  SiePersonClassification,
  SiePersonLookupResponse,
} from "../Models/SiePersonLookup";

type PersonData = NonNullable<SiePersonLookupResponse["persona"]>;
type Situation = NonNullable<SiePersonLookupResponse["situacionInstitucional"]>;

export function testConfig(overrides: Partial<SiePersonLookupConfig> = {}): SiePersonLookupConfig {
  return {
    enabled: true,
    baseUrl: "http://localhost:8081/servicio-eventos/api",
    user: "lookup-user",
    password: "lookup-pass",
    connectTimeoutMs: 5_000,
    readTimeoutMs: 10_000,
    totalTimeoutMs: 15_000,
    ...overrides,
  };
}

export function person(overrides: Partial<PersonData> = {}): PersonData {
  return {
    codigo: "P0000001234",
    tipoDocumento: "DNI",
    numeroDocumento: "41000057",
    nombres: "Ana",
    apellidoPaterno: "Perez",
    apellidoMaterno: "Gomez",
    dadoDeBaja: false,
    fallecido: false,
    ...overrides,
  };
}

export function situationFor(
  classification: SiePersonClassification,
  overrides: Partial<Situation> = {},
): Situation {
  const base: Situation = {
    tieneRegistro: true,
    codigoAsociado: "06268",
    estado: "A",
    estadoDescripcion: "Activo",
    fechaIncorporacion: "2020-01-01",
    finMembresia: "2026-12-31",
    cantidadRegistros: 1,
    cantidadRegistrosHistoricos: 0,
    clasificacionIngreso: classification,
    nuevoPermitido: false,
    reingresoPermitido: false,
    bloqueos: [],
    motivo: "Situación institucional de prueba.",
  };

  if (classification === "NUEVO") {
    return {
      ...base,
      tieneRegistro: false,
      codigoAsociado: null,
      estado: null,
      estadoDescripcion: null,
      fechaIncorporacion: null,
      finMembresia: null,
      cantidadRegistros: 0,
      cantidadRegistrosHistoricos: 0,
      nuevoPermitido: true,
      reingresoPermitido: false,
      bloqueos: [],
      ...overrides,
    };
  }
  if (classification === "REINGRESO") {
    return {
      ...base,
      codigoAsociado: "05000",
      estado: "X",
      estadoDescripcion: "Separado",
      nuevoPermitido: false,
      reingresoPermitido: true,
      bloqueos: [],
      ...overrides,
    };
  }
  if (classification === "BLOQUEADO") {
    return {
      ...base,
      estado: "F",
      estadoDescripcion: "Fallecido",
      nuevoPermitido: false,
      reingresoPermitido: false,
      bloqueos: ["PERSONA_FALLECIDA"],
      ...overrides,
    };
  }
  if (classification === "REVISION_MANUAL") {
    return {
      ...base,
      cantidadRegistros: 2,
      cantidadRegistrosHistoricos: 1,
      nuevoPermitido: false,
      reingresoPermitido: false,
      bloqueos: ["MULTIPLES_REGISTROS_VIGENTES"],
      ...overrides,
    };
  }
  return {
    ...base,
    nuevoPermitido: false,
    reingresoPermitido: false,
    ...overrides,
  };
}

export function foundResponse(
  classification: SiePersonClassification = "ASOCIADO_EXISTENTE",
  overrides: { persona?: Partial<PersonData>; situation?: Partial<Situation> } = {},
): SiePersonLookupResponse {
  return {
    estado: true,
    resultado: "FOUND",
    persona: person(overrides.persona),
    situacionInstitucional: situationFor(classification, overrides.situation),
    coincidencias: null,
    motivo: null,
  };
}

export function notFoundResponse(): SiePersonLookupResponse {
  return {
    estado: false,
    resultado: "NOT_FOUND",
    persona: null,
    situacionInstitucional: null,
    coincidencias: null,
    motivo: "No existe una persona con ese documento.",
  };
}

export function ambiguousResponse(coincidencias = 2): SiePersonLookupResponse {
  return {
    estado: false,
    resultado: "AMBIGUOUS",
    persona: null,
    situacionInstitucional: null,
    coincidencias,
    motivo: "Existen múltiples personas con ese documento.",
  };
}

export function foundResult(
  classification: SiePersonClassification = "ASOCIADO_EXISTENTE",
  overrides: { persona?: Partial<PersonData>; situation?: Partial<Situation> } = {},
): InstitutionalPersonLookupResult {
  const response = foundResponse(classification, overrides);
  if (!response.persona || !response.situacionInstitucional) {
    throw new Error("fixture inválido");
  }
  return {
    outcome: "FOUND",
    correlationId: "corr-test-1234",
    person: response.persona,
    situation: response.situacionInstitucional,
    message: "Mensaje de negocio de prueba.",
    reason: response.situacionInstitucional.motivo,
  };
}
