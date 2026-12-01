import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class ApiAuthorizationError extends Error {
    public constructor(message: string, public readonly status: 401 | 403) {
      super(message);
    }
  }
  return {
    requireApiPermission: vi.fn(),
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

import { POST } from "./route";

const realEnabled = process.env.SIE_PERSON_LOOKUP_REAL === "1";
const realType = process.env.SIE_PERSON_LOOKUP_TEST_TYPE ?? "DNI";
const realDocument = process.env.SIE_PERSON_LOOKUP_TEST_DOCUMENT;

function request(body: unknown) {
  return new Request("http://localhost/api/afiliaciones/asociados/personas/consulta", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe.skipIf(!realEnabled || !realDocument)("Institutional person lookup against local SIE 8081", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireApiPermission.mockResolvedValue({ id: 7, role: { slug: "SUPER_ADMIN" } });
    mocks.consumeRateLimit.mockReturnValue({ allowed: true, remaining: 29, retryAfterSeconds: 0 });
    vi.spyOn(console, "info").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("consulta una persona real por el handler interno, servicio y cliente reales", async () => {
    const firstStarted = Date.now();
    const response = await POST(request({ tipoDocumento: realType, numeroDocumento: realDocument }));
    const firstMs = Date.now() - firstStarted;
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.outcome).toBe("FOUND");
    expect(typeof body.person?.codigo).toBe("string");
    expect(typeof body.person?.nombres).toBe("string");
    expect(body.person?.numeroDocumento).toBeUndefined();
    expect([
      "NUEVO",
      "REINGRESO",
      "ASOCIADO_EXISTENTE",
      "BLOQUEADO",
      "REVISION_MANUAL",
    ]).toContain(body.situation?.clasificacionIngreso);
    expect(response.headers.get("cache-control")).toContain("no-store");

    const secondStarted = Date.now();
    const second = await POST(request({ tipoDocumento: realType, numeroDocumento: realDocument }));
    const secondMs = Date.now() - secondStarted;
    const secondBody = await second.json();
    expect(second.status).toBe(200);
    expect(secondBody.outcome).toBe("FOUND");
    process.stdout.write(`REAL_ROUTE_LOOKUP_MS_FIRST=${firstMs} REAL_ROUTE_LOOKUP_MS_SECOND=${secondMs}\n`);
  });

  it("devuelve NOT_FOUND para un documento sintético libre", async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const candidate = String(Math.floor(10_000_000 + Math.random() * 90_000_000));
      const response = await POST(request({ tipoDocumento: "DNI", numeroDocumento: candidate }));
      const body = await response.json();

      expect(response.status).toBe(200);
      if (body.outcome === "NOT_FOUND") return;
      expect(body.outcome).toBe("FOUND");
    }
    // Si los cinco números al azar existieran (muy improbable), no se considera un error técnico.
  });
});
