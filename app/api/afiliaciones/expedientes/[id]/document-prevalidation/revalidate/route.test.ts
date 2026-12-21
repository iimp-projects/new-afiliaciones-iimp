import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requireApiPermission: vi.fn(),
  revalidateStored: vi.fn(),
}));

vi.mock("@/modules/auth/context/api-authorization", () => {
  class ApiAuthorizationError extends Error {
    public constructor(message: string, public readonly status: 401 | 403) {
      super(message);
      this.name = "ApiAuthorizationError";
    }
  }
  return { ApiAuthorizationError, requireApiPermission: mocks.requireApiPermission };
});

vi.mock(
  "@/modules/afiliaciones/document-validation/Services/DocumentPrevalidationService",
  async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/modules/afiliaciones/document-validation/Services/DocumentPrevalidationService")>();
    return {
      ...actual,
      DocumentPrevalidationService: class {
        public constructor(_config: unknown) {}
        public revalidateStored = mocks.revalidateStored;
      },
    };
  },
);

import { POST } from "./route";
import { ApiAuthorizationError } from "@/modules/auth/context/api-authorization";
import { DocumentPrevalidationServiceError } from "@/modules/afiliaciones/document-validation/Services/DocumentPrevalidationService";
import { documentPrevalidationRateLimiter } from "@/modules/afiliaciones/document-validation/Services/InMemoryRateLimiter";

function request(body: unknown) {
  return new NextRequest("http://localhost/api/afiliaciones/expedientes/42/document-prevalidation/revalidate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function successData() {
  const current = {
    id: "row-new",
    fileUrl: "https://s3.example/constancia.pdf",
    fileName: "constancia.pdf",
    status: "COMPLETED",
    result: "PREVALIDATED",
    extraction: null,
    rules: [],
    warnings: [],
    modelUsed: "gemini-3.5-flash",
    modelVersion: null,
    rulesVersion: "1.1.0",
    promptVersion: "1.1.0",
    extractionSchemaVersion: "1.1.0",
    durationMs: 1000,
    cacheHit: false,
    errorCode: null,
    analyzedAt: "2026-12-21T12:00:00.000Z",
    createdAt: "2026-12-21T12:00:00.000Z",
  };
  return {
    previous: { ...current, id: "row-old", result: "OBSERVED", rulesVersion: "1.0.0", promptVersion: "1.0.0", extractionSchemaVersion: "1.0.0" },
    current,
    changedRules: [{ code: "R06", label: "Vigencia académica", previousStatus: "FAIL", currentStatus: "PASS", previousMessage: "old", currentMessage: "new" }],
    resultChanged: true,
    reused: false,
    executedByUserId: 7,
    executedAt: "2026-12-21T12:00:00.000Z",
  };
}

async function callRoute(body: unknown = { prevalidationId: "row-old" }) {
  const response = await POST(request(body), { params: Promise.resolve({ id: "42" }) });
  return { response, body: await response.json() };
}

describe("POST /api/afiliaciones/expedientes/[id]/document-prevalidation/revalidate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("DOCUMENT_AI_VALIDATION_ENABLED", "true");
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubEnv("DOCUMENT_AI_MODEL", "gemini-3.5-flash");
    documentPrevalidationRateLimiter.reset();
    mocks.requireApiPermission.mockResolvedValue({ id: 7, role: { slug: "SUPER_ADMIN" } });
    mocks.revalidateStored.mockResolvedValue(successData());
  });

  it("exige permiso de actualización y rol autorizado y registra al actor", async () => {
    const { response, body } = await callRoute();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(mocks.requireApiPermission).toHaveBeenCalledWith("update", "applications");
    expect(mocks.revalidateStored).toHaveBeenCalledWith({
      applicationId: 42,
      prevalidationId: "row-old",
      actorUserId: 7,
      trigger: "ADMIN_UI",
    });
  });

  it("rechaza roles sin permiso para gestionar expedientes", async () => {
    mocks.requireApiPermission.mockResolvedValue({ id: 7, role: { slug: "COMITE" } });
    const { response } = await callRoute();
    expect(response.status).toBe(403);
    expect(mocks.revalidateStored).not.toHaveBeenCalled();
  });

  it("propaga rechazo de autorización", async () => {
    mocks.requireApiPermission.mockRejectedValue(new ApiAuthorizationError("No autorizado.", 403));
    const { response } = await callRoute();
    expect(response.status).toBe(403);
  });

  it("valida el identificador de prevalidación", async () => {
    const { response, body } = await callRoute({ prevalidationId: "" });
    expect(response.status).toBe(400);
    expect(body.code).toBe("INVALID_PREVALIDATION_ID");
    expect(mocks.revalidateStored).not.toHaveBeenCalled();
  });

  it("no ejecuta si la prevalidación documental está deshabilitada", async () => {
    vi.stubEnv("DOCUMENT_AI_VALIDATION_ENABLED", "false");
    const { response, body } = await callRoute();
    expect(response.status).toBe(409);
    expect(body.code).toBe("DOCUMENT_AI_DISABLED");
    expect(mocks.revalidateStored).not.toHaveBeenCalled();
  });

  it("mapea errores de dominio como archivo no disponible", async () => {
    mocks.revalidateStored.mockRejectedValue(
      new DocumentPrevalidationServiceError(
        "SOURCE_FILE_NOT_AVAILABLE",
        "El archivo original ya no está disponible en el almacenamiento.",
        409,
      ),
    );
    const { response, body } = await callRoute();
    expect(response.status).toBe(409);
    expect(body.code).toBe("SOURCE_FILE_NOT_AVAILABLE");
  });

  it("aplica rate limiting a las revalidaciones administrativas", async () => {
    for (let index = 0; index < 10; index += 1) {
      const { response } = await callRoute();
      expect(response.status).toBe(200);
    }
    const limited = await callRoute();
    expect(limited.response.status).toBe(429);
    expect(limited.body.code).toBe("RATE_LIMITED");
    expect(mocks.revalidateStored).toHaveBeenCalledTimes(10);
  });
});
