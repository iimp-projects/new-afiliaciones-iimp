import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InstitutionalPersonLinkError } from "@/modules/afiliaciones/associates-integration/Models/InstitutionalPersonLink";

const mocks = vi.hoisted(() => {
  class ApiAuthorizationError extends Error {
    public constructor(message: string, public readonly status: 401 | 403) { super(message); }
  }
  return {
    requireApiPermission: vi.fn(),
    consumeRateLimit: vi.fn(),
    isSiePersonLinkEnabled: vi.fn(),
    getStatus: vi.fn(),
    link: vi.fn(),
    ApiAuthorizationError,
  };
});

vi.mock("@/modules/auth/context/api-authorization", () => ({
  ApiAuthorizationError: mocks.ApiAuthorizationError,
  requireApiPermission: mocks.requireApiPermission,
}));
vi.mock("@/lib/security/rate-limit", () => ({ consumeRateLimit: mocks.consumeRateLimit }));
vi.mock("@/modules/afiliaciones/associates-integration/Config/SiePersonLinkConfig", () => ({
  isSiePersonLinkEnabled: mocks.isSiePersonLinkEnabled,
}));
vi.mock("@/modules/afiliaciones/associates-integration/Services/InstitutionalPersonLinkService", () => ({
  institutionalPersonLinkService: { getStatus: mocks.getStatus, link: mocks.link },
}));

import { GET, POST } from "./route";

const params = { params: Promise.resolve({ personId: "1" }) };
const user = { id: 7, role: { slug: "SUPER_ADMIN" } };
const link = {
  id: 10,
  personId: 1,
  epeCod: "P0000001234",
  linkedAt: new Date("2026-11-30T12:00:00.000Z"),
  lastVerifiedAt: new Date("2026-11-30T12:00:00.000Z"),
  source: "ADMINISTRATIVE_LINK",
  linkedByUserId: 7,
  createdAt: new Date("2026-11-30T12:00:00.000Z"),
  updatedAt: new Date("2026-11-30T12:00:00.000Z"),
};
const status = { status: "PENDING", link: null, reviewRequired: false, reasons: [], internalCode: "A-00001", institutionalCode: "06268" };

function getRequest() {
  return new Request("http://localhost/api/afiliaciones/asociados/person/1/vinculacion-sie");
}

function postRequest(body: unknown = {}) {
  return new Request("http://localhost/api/afiliaciones/asociados/person/1/vinculacion-sie", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("/person/[personId]/vinculacion-sie", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    mocks.requireApiPermission.mockResolvedValue(user);
    mocks.consumeRateLimit.mockReturnValue({ allowed: true, remaining: 59, retryAfterSeconds: 0 });
    mocks.isSiePersonLinkEnabled.mockReturnValue(true);
    mocks.getStatus.mockResolvedValue(status);
    mocks.link.mockResolvedValue({ status: "LINKED", link });
  });
  afterEach(() => vi.restoreAllMocks());

  it("GET exige read:associates y devuelve estado sin caché", async () => {
    const response = await GET(getRequest(), params);

    expect(response.status).toBe(200);
    expect(mocks.requireApiPermission).toHaveBeenCalledWith("read", "associates");
    expect(response.headers.get("cache-control")).toContain("no-store");
    await expect(response.json()).resolves.toMatchObject({ success: true, data: { status: "PENDING" } });
  });

  it("GET protege sesión, permiso y feature flag", async () => {
    mocks.requireApiPermission.mockRejectedValueOnce(new mocks.ApiAuthorizationError("x", 401));
    expect((await GET(getRequest(), params)).status).toBe(401);

    mocks.requireApiPermission.mockRejectedValueOnce(new mocks.ApiAuthorizationError("x", 403));
    expect((await GET(getRequest(), params)).status).toBe(403);

    mocks.isSiePersonLinkEnabled.mockReturnValue(false);
    const disabled = await GET(getRequest(), params);
    expect(disabled.status).toBe(503);
    await expect(disabled.json()).resolves.toMatchObject({ code: "FEATURE_DISABLED" });
    expect(mocks.getStatus).not.toHaveBeenCalled();
  });

  it("GET aplica rate limit", async () => {
    mocks.consumeRateLimit.mockReturnValue({ allowed: false, remaining: 0, retryAfterSeconds: 12 });
    const response = await GET(getRequest(), params);
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("12");
  });

  it("POST exige manage:all y vincula con respuesta segura", async () => {
    const response = await POST(postRequest({ expectedEpeCod: "P0000001234" }), params);

    expect(response.status).toBe(200);
    expect(mocks.requireApiPermission).toHaveBeenCalledWith("manage", "all");
    expect(mocks.link).toHaveBeenCalledWith(1, {
      actorUserId: 7,
      correlationId: expect.any(String),
      expectedEpeCod: "P0000001234",
    });
    await expect(response.json()).resolves.toMatchObject({ success: true, data: { status: "LINKED" } });
  });

  it("POST acepta cuerpo vacío y no confía en él para la identidad", async () => {
    const response = await POST(postRequest({}), params);
    expect(response.status).toBe(200);
    expect(mocks.link).toHaveBeenCalledWith(1, expect.objectContaining({ expectedEpeCod: undefined }));
  });

  it("POST rechaza body inválido sin llamar al servicio", async () => {
    const response = await POST(new Request("http://localhost/api/afiliaciones/asociados/person/1/vinculacion-sie", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{",
    }), params);
    expect(response.status).toBe(400);
    expect(mocks.link).not.toHaveBeenCalled();
  });

  it("POST diferencia feature flag y rate limit", async () => {
    mocks.isSiePersonLinkEnabled.mockReturnValue(false);
    expect((await POST(postRequest(), params)).status).toBe(503);

    mocks.isSiePersonLinkEnabled.mockReturnValue(true);
    mocks.consumeRateLimit.mockReturnValue({ allowed: false, remaining: 0, retryAfterSeconds: 20 });
    const limited = await POST(postRequest(), params);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("20");
  });

  it.each([
    ["PERSON_NOT_FOUND", 404],
    ["SIE_PERSON_NOT_FOUND", 404],
    ["PERSON_ALREADY_LINKED", 409],
    ["SIE_IDENTITY_ALREADY_LINKED", 409],
    ["IDENTITY_MISMATCH", 422],
    ["AMBIGUOUS_IDENTITY", 422],
    ["MANUAL_REVIEW_REQUIRED", 422],
    ["INSTITUTIONAL_RESTRICTION", 422],
    ["UNSUPPORTED_DOCUMENT", 422],
    ["SIE_UNAVAILABLE", 503],
    ["INVALID_RESPONSE", 502],
    ["CONFIGURATION_ERROR", 503],
  ] as const)("mapea %s a HTTP %i", async (code, expectedStatus) => {
    mocks.link.mockRejectedValue(new InstitutionalPersonLinkError("safe message", code));
    const response = await POST(postRequest({ expectedEpeCod: "P0000001234" }), params);
    expect(response.status).toBe(expectedStatus);
    const body = await response.json();
    expect(body).toMatchObject({ success: false, outcome: "ERROR", code });
    expect(JSON.stringify(body)).not.toContain("41000057");
  });

  it("maneja persona inválida y errores inesperados", async () => {
    const invalid = await GET(new Request("http://localhost/api/afiliaciones/asociados/person/abc/vinculacion-sie"), { params: Promise.resolve({ personId: "abc" }) });
    expect(invalid.status).toBe(400);

    mocks.link.mockRejectedValue(new Error("db internals"));
    const response = await POST(postRequest(), params);
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("db internals");
  });

  it("no registra documentos ni nombres en logs", async () => {
    const log = vi.spyOn(console, "info").mockImplementation(() => undefined);
    await GET(getRequest(), params);

    const logged = log.mock.calls.map((call) => String(call[0])).join(" ");
    expect(logged).toContain("institutional_person_link_read");
    expect(logged).not.toContain("41000057");
    expect(logged).not.toContain("Ana");
  });
});
