import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { situationFor } from "@/modules/afiliaciones/associates-integration/Tests/siePersonFixtures";
import type {
  InstitutionalPersonLookupBusinessResult,
  InstitutionalPersonLookupErrorResult,
} from "../Services/institutionalPersonLookupApi";
import {
  blockerLabel,
  buildPersonName,
  classificationLabel,
  cooldownSecondsFromError,
  dateText,
  documentTypeLabel,
  presentLookupError,
  shouldShowCorrelationId,
} from "../Services/institutionalPersonLookupPresentation";
import { InstitutionalPersonLookupResult } from "../Components/InstitutionalPersonLookupResult";
import { InstitutionalPersonLookupTrigger } from "../Components/InstitutionalPersonLookupTrigger";

const person = {
  codigo: "P0000001234",
  tipoDocumento: "DNI" as const,
  nombres: "Ana",
  apellidoPaterno: "Perez",
  apellidoMaterno: "Gomez",
  dadoDeBaja: false,
  fallecido: false,
};

function found(
  classification: Parameters<typeof situationFor>[0],
  message = "Mensaje institucional de prueba.",
): InstitutionalPersonLookupBusinessResult {
  return {
    kind: "FOUND",
    correlationId: "corr-ui-1234",
    person,
    situation: situationFor(classification),
    message,
  };
}

const document = { tipoDocumento: "DNI" as const, numeroDocumento: "41000057" };

describe("InstitutionalPersonLookupTrigger", () => {
  it("solo se renderiza con permiso y feature flag", () => {
    const html = renderToStaticMarkup(
      <InstitutionalPersonLookupTrigger canLookup enabled onOpen={vi.fn()} />,
    );
    expect(html).toContain("Consultar persona");
    expect(html).toContain("aria-label=\"Consultar persona en el maestro institucional de SIE\"");

    expect(renderToStaticMarkup(<InstitutionalPersonLookupTrigger canLookup={false} enabled onOpen={vi.fn()} />)).toBe("");
    expect(renderToStaticMarkup(<InstitutionalPersonLookupTrigger canLookup enabled={false} onOpen={vi.fn()} />)).toBe("");
  });
});

describe("InstitutionalPersonLookupResult", () => {
  it("muestra FOUND con EPeCod, SocCod, estado y nota de membresía", () => {
    const html = renderToStaticMarkup(
      <InstitutionalPersonLookupResult result={found("ASOCIADO_EXISTENTE")} document={document} />,
    );

    expect(html).toContain("Ana Perez Gomez");
    expect(html).toContain("Código de persona");
    expect(html).toContain("P0000001234");
    expect(html).toContain("Código de asociado");
    expect(html).toContain("06268");
    expect(html).toContain("Asociado existente");
    expect(html).toContain("41000057");
    expect(html).toContain("Fin de membresía");
    expect(html).toContain("no confirma pagos");
    expect(html).not.toContain("Crear asociado");
    expect(html).not.toContain("Vincular");
    expect(html).not.toContain("Reincorporar");
  });

  it("distingue NUEVO sin inventar código institucional", () => {
    const html = renderToStaticMarkup(
      <InstitutionalPersonLookupResult result={found("NUEVO", "No registra código previo.")} document={document} />,
    );
    expect(html).toContain("Sin membresía");
    expect(html).toContain("No asignado");
    expect(html).toContain("puede ser evaluada para una nueva incorporación");
    expect(html).not.toContain("06268");
  });

  it.each([
    ["REINGRESO", "Reincorporación"],
    ["BLOQUEADO", "Bloqueado"],
    ["REVISION_MANUAL", "Revisión manual"],
  ] as const)("muestra la clasificación %s", (classification, label) => {
    const html = renderToStaticMarkup(
      <InstitutionalPersonLookupResult result={found(classification)} document={document} />,
    );
    expect(html).toContain(label);
  });

  it("expone bloqueos en lenguaje funcional", () => {
    const result = found("REVISION_MANUAL");
    if (result.kind === "FOUND") result.situation = { ...result.situation, bloqueos: ["MULTIPLES_REGISTROS_VIGENTES", "PERSONA_DADA_DE_BAJA"] };
    const html = renderToStaticMarkup(<InstitutionalPersonLookupResult result={result} document={document} />);
    expect(html).toContain("Existen múltiples registros institucionales vigentes.");
    expect(html).toContain("Persona dada de baja en el padrón institucional.");
  });

  it("muestra NOT_FOUND y AMBIGUOUS sin candidatos ni acciones", () => {
    const notFound = renderToStaticMarkup(
      <InstitutionalPersonLookupResult
        result={{ kind: "NOT_FOUND", correlationId: "c", message: "No existe en SIE." }}
        document={document}
      />,
    );
    expect(notFound).toContain("Persona no encontrada en SIE");
    expect(notFound).toContain("no confirma que la persona no exista en Afiliaciones");
    expect(notFound).not.toContain("Crear asociado");

    const ambiguous = renderToStaticMarkup(
      <InstitutionalPersonLookupResult
        result={{ kind: "AMBIGUOUS", correlationId: "c", coincidencias: 3, message: "Múltiples coincidencias." }}
        document={document}
      />,
    );
    expect(ambiguous).toContain("varias coincidencias");
    expect(ambiguous).toContain("Coincidencias detectadas: 3");
    expect(ambiguous).toContain("no se selecciona ninguna persona");
  });

  it("no pinta valores inventados cuando los datos personales son nulos", () => {
    const result = found("ASOCIADO_EXISTENTE");
    if (result.kind === "FOUND") {
      result.person = { ...result.person, nombres: null, apellidoPaterno: null, apellidoMaterno: null };
      result.situation = { ...result.situation, codigoAsociado: null, estado: null, estadoDescripcion: null, fechaIncorporacion: null, finMembresia: null };
    }
    const html = renderToStaticMarkup(<InstitutionalPersonLookupResult result={result} document={document} />);
    expect(html).toContain("Sin nombre registrado");
    expect(html).toContain("No asignado");
    expect(html).not.toContain("undefined");
    expect(html).not.toContain("null");
  });
});

describe("institutional person lookup presentation helpers", () => {
  it("etiqueta documentos, clasificaciones y bloqueos", () => {
    expect(documentTypeLabel("DNI")).toBe("DNI");
    expect(documentTypeLabel("CE")).toBe("Carné de extranjería");
    expect(documentTypeLabel("PASSPORT")).toBe("Pasaporte");
    expect(classificationLabel("NUEVO")).toBe("Sin membresía");
    expect(classificationLabel("ASOCIADO_EXISTENTE")).toBe("Asociado existente");
    expect(blockerLabel("PERSONA_DADA_DE_BAJA")).toContain("dada de baja");
    expect(blockerLabel("OTRO_CODIGO")).toBe("OTRO_CODIGO");
  });

  it("construye el nombre sin inventar y formatea fechas nulas", () => {
    expect(buildPersonName(person)).toBe("Ana Perez Gomez");
    expect(buildPersonName({ ...person, nombres: null, apellidoPaterno: null, apellidoMaterno: null })).toBe("Sin nombre registrado");
    expect(dateText("2026-12-31")).toBe("31/12/2026");
    expect(dateText(null)).toBe("No registra");
  });

  it("presenta errores funcionales y referencia de soporte solo cuando corresponde", () => {
    const timeout: InstitutionalPersonLookupErrorResult = {
      kind: "ERROR",
      code: "SIE_TIMEOUT",
      message: "timeout técnico",
      correlationId: "corr-1234",
    };
    const forbidden: InstitutionalPersonLookupErrorResult = {
      kind: "ERROR",
      code: "FORBIDDEN_INTERNAL",
      message: "forbidden",
      correlationId: "corr-1234",
    };
    const invalid: InstitutionalPersonLookupErrorResult = {
      kind: "ERROR",
      code: "INVALID_REQUEST",
      message: "invalid",
      issues: [{ path: "numeroDocumento", message: "El DNI debe tener 8 dígitos." }],
    };
    const rateLimited: InstitutionalPersonLookupErrorResult = {
      kind: "ERROR",
      code: "SIE_RATE_LIMITED",
      message: "rate",
      retryAfterSeconds: 12,
    };

    expect(presentLookupError(timeout)).toContain("no respondió a tiempo");
    expect(presentLookupError(forbidden)).toContain("No tienes permiso");
    expect(presentLookupError(invalid)).toBe("El DNI debe tener 8 dígitos.");
    expect(shouldShowCorrelationId(timeout)).toBe(true);
    expect(shouldShowCorrelationId(forbidden)).toBe(false);
    expect(cooldownSecondsFromError(rateLimited)).toBe(12);
    expect(cooldownSecondsFromError(timeout)).toBe(0);
  });
});
