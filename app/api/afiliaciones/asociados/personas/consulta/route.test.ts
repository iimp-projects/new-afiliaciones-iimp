import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SiePersonLookupError, type SiePersonLookupErrorCode } from "@/modules/afiliaciones/associates-integration/Models/SiePersonLookup";
import { foundResult } from "@/modules/afiliaciones/associates-integration/Tests/siePersonFixtures";

const mocks = vi.hoisted(() => {
  class ApiAuthorizationError extends Error {
    public constructor(message: string, public readonly status: 401 | 403) {
      super(message);
    }
  }
  return {
    requireApiPermission: vi.fn(),
    lookup: vi.fn(),
    consumeRateLimit: vi.fn(),
    ApiAuthorizationError,
  };
});

vi.mock("@/modules/auth/context/api-authorization", () => ({
  ApiAuthorizationError: mocks.ApiAuthorizationError,
  requireApiPermission: mocks.requireApiPermission,
}));
vi.mock("@/lib/security/rate-limit", () => ({
  consumeRateLimit: mocks.consumeRateLimit,
}));
vi.mock("@/modules/afiliaciones/associates-integration/Services/InstitutionalPersonLookupService", () => ({
  InstitutionalPersonLookupService: class {
    public lookup = mocks.lookup;
  },
}));

import { POST } from "./route";

const user = { id: 7, role: { slug: "SUPER_ADMIN" } };

function request(body: unknown, headers: Record<string, string> = {}) {
  return new Request("http://localhost/api/afiliaciones/asociados/personas/consulta", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const validBody = { tipoDocumento: "DNI", numeroDocumento: "41000057" };

describe("POST /api/afiliaciones/asociados/personas/consulta", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("SIE_PERSON_LOOKUP_ENABLED", "true");
    vi.stubEnv("SIE_PERSON_LOOKUP_BASE_URL", "http://localhost:8081/servicio-eventos/api");
    vi.stubEnv("SIE_PERSON_LOOKUP_USER", "lookup-user");
    vi.stubEnv("SIE_PERSON_LOOKUP_PASSWORD", "lookup-pass");
    mocks.requireApiPermission.mockResolvedValue(user);
    mocks.consumeRateLimit.mockReturnValue({ allowed: true, remaining: 29, retryAfterSeconds: 0 });
    mocks.lookup.mockResolvedValue(foundResult());
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each([
    [401, "UNAUTHENTICATED"],
    [403, "FORBIDDEN_INTERNAL"],
  ] as const)("rechaza sesión/perfil con %i sin consultar SIE", async (status, code) => {
    mocks.requireApiPermission.mockRejectedValue(new mocks.ApiAuthorizationError("ignored", status));

    const response = await POST(request(validBody));

    expect(response.status).toBe(status);
    await expect(response.json()).resolves.toMatchObject({ success: false, outcome: "ERROR", code });
    expect(mocks.lookup).not.toHaveBeenCalled();
  });

  it("distingue integración deshabilitada", async () => {
    vi.stubEnv("SIE_PERSON_LOOKUP_ENABLED", "false");

    const response = await POST(request(validBody));

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ code: "FEATURE_DISABLED" });
    expect(mocks.lookup).not.toHaveBeenCalled();
  });

  it("distingue configuración incorrecta", async () => {
    vi.stubEnv("SIE_PERSON_LOOKUP_BASE_URL", "");

    const response = await POST(request(validBody));

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ code: "CONFIGURATION_ERROR" });
    expect(mocks.lookup).not.toHaveBeenCalled();
  });

  it("aplica rate limiting administrativo", async () => {
    mocks.consumeRateLimit.mockReturnValue({ allowed: false, remaining: 0, retryAfterSeconds: 42 });

    const response = await POST(request(validBody));

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("42");
    await expect(response.json()).resolves.toMatchObject({ code: "RATE_LIMITED" });
    expect(mocks.lookup).not.toHaveBeenCalled();
  });

  it("rechaza JSON inválido", async () => {
    const response = await POST(request("no-es-json"));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ code: "INVALID_REQUEST" });
    expect(mocks.lookup).not.toHaveBeenCalled();
  });

  it("rechaza documentos inválidos sin exponer el valor", async () => {
    const response = await POST(request({ tipoDocumento: "DNI", numeroDocumento: "123" }));
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body).toMatchObject({ success: false, outcome: "ERROR", code: "INVALID_REQUEST" });
    expect(body.issues).toEqual([{ path: "numeroDocumento", message: "El DNI debe tener 8 dígitos." }]);
    expect(mocks.lookup).not.toHaveBeenCalled();
  });

  it("devuelve FOUND sin número de documento y sin datos crudos de SIE", async () => {
    const log = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const response = await POST(request(validBody));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      success: true,
      outcome: "FOUND",
      person: { codigo: "P0000001234", nombres: "Ana" },
      situation: { codigoAsociado: "06268", clasificacionIngreso: "ASOCIADO_EXISTENTE" },
      message: "Mensaje de negocio de prueba.",
    });
    expect(body.person.numeroDocumento).toBeUndefined();
    expect(body.estado).toBeUndefined();
    expect(body.resultado).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain("41000057");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("x-correlation-id")).toBeTruthy();

    const logged = log.mock.calls.map((call) => String(call[0])).join(" ");
    expect(logged).toContain("institutional_person_lookup");
    expect(logged).toContain("\"outcome\":\"FOUND\"");
    expect(logged).not.toContain("41000057");
    expect(logged).not.toContain("Ana");
    expect(logged).not.toContain("lookup-pass");
  });

  it("devuelve NOT_FOUND como resultado de negocio", async () => {
    mocks.lookup.mockResolvedValue({
      outcome: "NOT_FOUND",
      correlationId: "corr-test-1234",
      message: "No se encontró una persona con ese documento en SIE.",
    });

    const response = await POST(request(validBody));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      outcome: "NOT_FOUND",
      message: "No se encontró una persona con ese documento en SIE.",
    });
  });

  it("devuelve AMBIGUOUS como resultado de negocio", async () => {
    mocks.lookup.mockResolvedValue({
      outcome: "AMBIGUOUS",
      correlationId: "corr-test-1234",
      coincidencias: 2,
      message: "SIE reportó múltiples coincidencias para ese documento; se requiere revisión manual.",
    });

    const response = await POST(request(validBody));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      outcome: "AMBIGUOUS",
      coincidencias: 2,
    });
  });

  it("respeta un correlation ID válido y no refleja uno inválido", async () => {
    const valid = await POST(request(validBody, { "x-correlation-id": "corr-abc-12345678" }));
    expect(valid.headers.get("x-correlation-id")).toBe("corr-abc-12345678");

    const invalid = await POST(request(validBody, { "x-correlation-id": "<script>alert(1)</script>" }));
    expect(invalid.headers.get("x-correlation-id")).toMatch(/^[0-9a-f-]{36}$/);
  });

  it.each([
    ["SIE_AUTHENTICATION", 502],
    ["SIE_FORBIDDEN", 502],
    ["SIE_BAD_REQUEST", 502],
    ["SIE_ENDPOINT_NOT_FOUND", 502],
    ["SIE_SERVER_ERROR", 502],
    ["SIE_TIMEOUT", 504],
    ["SIE_CONNECTION", 502],
    ["SIE_INVALID_RESPONSE", 502],
    ["SIE_UNAVAILABLE", 503],
    ["FEATURE_DISABLED", 503],
    ["CONFIGURATION_ERROR", 503],
    ["INVALID_REQUEST", 400],
  ] as const)("mapea %s a HTTP %i sin convertirlo en NOT_FOUND", async (code, status) => {
    mocks.lookup.mockRejectedValue(
      new SiePersonLookupError("detalle upstream sensible", {
        code: code as SiePersonLookupErrorCode,
        retryable: status >= 500,
      }),
    );

    const response = await POST(request(validBody));
    const body = await response.json();

    expect(response.status).toBe(status);
    expect(body).toMatchObject({ success: false, outcome: "ERROR", code });
    expect(JSON.stringify(body)).not.toContain("detalle upstream sensible");
    expect(body.outcome).not.toBe("NOT_FOUND");
  });

  it("mapea 429 de SIE con Retry-After", async () => {
    mocks.lookup.mockRejectedValue(
      new SiePersonLookupError("rate", {
        code: "SIE_RATE_LIMITED",
        retryable: false,
        retryAfterMs: 60_000,
      }),
    );

    const response = await POST(request(validBody));

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("60");
    await expect(response.json()).resolves.toMatchObject({ code: "SIE_RATE_LIMITED" });
  });

  it("devuelve 500 genérico ante errores inesperados", async () => {
    mocks.lookup.mockRejectedValue(new Error("database internals"));

    const response = await POST(request(validBody));
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body).toMatchObject({ code: "INTERNAL_ERROR" });
    expect(JSON.stringify(body)).not.toContain("database internals");
  });
});
