import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { situationFor } from "@/modules/afiliaciones/associates-integration/Tests/siePersonFixtures";
import {
  INSTITUTIONAL_PERSON_LOOKUP_ENDPOINT,
  lookupInstitutionalPerson,
} from "../Services/institutionalPersonLookupApi";

const safePerson = {
  codigo: "P0000001234",
  tipoDocumento: "DNI",
  nombres: "Ana",
  apellidoPaterno: "Perez",
  apellidoMaterno: "Gomez",
  dadoDeBaja: false,
  fallecido: false,
};

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

const foundBody = {
  success: true,
  outcome: "FOUND",
  correlationId: "corr-found-1234",
  person: safePerson,
  situation: situationFor("ASOCIADO_EXISTENTE"),
  message: "SIE registra a la persona como asociada vigente.",
};

const notFoundBody = {
  success: true,
  outcome: "NOT_FOUND",
  correlationId: "corr-nf-1234",
  message: "No se encontró una persona con ese documento en SIE.",
};

const ambiguousBody = {
  success: true,
  outcome: "AMBIGUOUS",
  correlationId: "corr-amb-1234",
  coincidencias: 3,
  message: "SIE reportó múltiples coincidencias.",
};

const request = { tipoDocumento: "DNI" as const, numeroDocumento: "00012345" };

describe("lookupInstitutionalPerson", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it("llama solo a la API interna y conserva el documento", async () => {
    fetchMock.mockResolvedValue(json(foundBody));

    const result = await lookupInstitutionalPerson({ ...request, numeroDocumento: "  00012345  " });

    expect(fetchMock).toHaveBeenCalledWith(
      INSTITUTIONAL_PERSON_LOOKUP_ENDPOINT,
      expect.objectContaining({
        method: "POST",
        cache: "no-store",
        credentials: "same-origin",
        body: JSON.stringify({ tipoDocumento: "DNI", numeroDocumento: "00012345" }),
      }),
    );
    expect(result.kind).toBe("FOUND");
    if (result.kind === "FOUND") {
      expect(result.person.codigo).toBe("P0000001234");
      expect(result.situation.codigoAsociado).toBe("06268");
      expect(result.message).toContain("asociada vigente");
    }
  });

  it("mapea NOT_FOUND y AMBIGUOUS como resultados de negocio", async () => {
    fetchMock.mockResolvedValueOnce(json(notFoundBody)).mockResolvedValueOnce(json(ambiguousBody));

    const notFound = await lookupInstitutionalPerson(request);
    const ambiguous = await lookupInstitutionalPerson(request);

    expect(notFound).toMatchObject({ kind: "NOT_FOUND", correlationId: "corr-nf-1234" });
    expect(ambiguous).toMatchObject({ kind: "AMBIGUOUS", coincidencias: 3, correlationId: "corr-amb-1234" });
  });

  it("expone el error funcional de la API sin cuerpo crudo", async () => {
    fetchMock.mockResolvedValue(
      json(
        {
          success: false,
          outcome: "ERROR",
          code: "INVALID_REQUEST",
          message: "La solicitud no es válida.",
          correlationId: "corr-400-1234",
          issues: [{ path: "numeroDocumento", message: "El DNI debe tener 8 dígitos." }],
        },
        400,
      ),
    );

    const result = await lookupInstitutionalPerson(request);

    expect(result).toMatchObject({
      kind: "ERROR",
      code: "INVALID_REQUEST",
      status: 400,
      correlationId: "corr-400-1234",
      issues: [{ path: "numeroDocumento", message: "El DNI debe tener 8 dígitos." }],
    });
    expect(JSON.stringify(result)).not.toContain("<html>");
  });

  it.each([401, 403, 500])("mapea HTTP %i sin convertir en NOT_FOUND", async (status) => {
    fetchMock.mockResolvedValue(json({}, status));

    const result = await lookupInstitutionalPerson(request);

    expect(result.kind).toBe("ERROR");
    if (result.kind === "ERROR") {
      expect(result.status).toBe(status);
      expect(result.code).not.toBe("NOT_FOUND");
    }
  });

  it("lee Retry-After de un 429", async () => {
    fetchMock.mockResolvedValue(json({}, 429, { "retry-after": "12" }));

    const result = await lookupInstitutionalPerson(request);

    expect(result).toMatchObject({ kind: "ERROR", code: "RATE_LIMITED", status: 429, retryAfterSeconds: 12 });
  });

  it("rechaza una respuesta exitosa inválida", async () => {
    fetchMock.mockResolvedValue(json({ success: true, outcome: "FOUND", person: {} }));

    const result = await lookupInstitutionalPerson(request);

    expect(result).toMatchObject({ kind: "ERROR", code: "INVALID_RESPONSE" });
  });

  it("no llama a la red si la identidad es inválida", async () => {
    const result = await lookupInstitutionalPerson({ tipoDocumento: "DNI", numeroDocumento: "123" });

    expect(result).toMatchObject({ kind: "ERROR", code: "INVALID_REQUEST" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("distingue un error de conexión", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));

    const result = await lookupInstitutionalPerson(request);

    expect(result).toMatchObject({ kind: "ERROR", code: "NETWORK_ERROR" });
  });

  it("repropaga la cancelación sin inventar un resultado", async () => {
    fetchMock.mockRejectedValue(Object.assign(new Error("aborted"), { name: "AbortError" }));

    await expect(lookupInstitutionalPerson(request)).rejects.toMatchObject({ name: "AbortError" });
  });

  it("no escribe logs ni resultados sensibles", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    fetchMock.mockResolvedValue(json(foundBody));

    await lookupInstitutionalPerson(request);

    expect(info).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });
});
