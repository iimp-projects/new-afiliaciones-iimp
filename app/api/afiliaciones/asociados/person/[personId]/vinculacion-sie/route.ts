import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { ApiAuthorizationError, requireApiPermission } from "@/modules/auth/context/api-authorization";
import { isSiePersonLinkEnabled } from "@/modules/afiliaciones/associates-integration/Config/SiePersonLinkConfig";
import {
  InstitutionalPersonLinkError,
  type InstitutionalPersonLinkErrorCode,
} from "@/modules/afiliaciones/associates-integration/Models/InstitutionalPersonLink";
import { institutionalPersonLinkService } from "@/modules/afiliaciones/associates-integration/Services/InstitutionalPersonLinkService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
  Pragma: "no-cache",
  Expires: "0",
};

const expectedEpeCodSchema = z.object({
  expectedEpeCod: z.string().trim().min(1).max(20).regex(/^[A-Za-z0-9-]+$/).optional(),
});

type Params = { params: Promise<{ personId: string }> };

export async function GET(request: Request, { params }: Params) {
  const correlationId = resolveCorrelationId(request);
  const startedAt = Date.now();
  const personId = parsePersonId((await params).personId);
  if (!personId) return errorResponse("INVALID_REQUEST", "El identificador de persona no es válido.", 400, correlationId);

  let user: Awaited<ReturnType<typeof requireApiPermission>>;
  try {
    user = await requireApiPermission("read", "associates");
  } catch (error) {
    return authorizationResponse(error, correlationId, startedAt);
  }
  if (!isSiePersonLinkEnabled()) {
    return errorResponse("FEATURE_DISABLED", "La vinculación institucional no está habilitada.", 503, correlationId);
  }
  const rate = consumeRateLimit(`institutional-person-link-read:${user.id}`, 60, 60_000);
  if (!rate.allowed) {
    return errorResponse("RATE_LIMITED", "Demasiadas consultas. Intenta nuevamente en un minuto.", 429, correlationId, {
      "Retry-After": String(rate.retryAfterSeconds),
    });
  }

  try {
    const status = await institutionalPersonLinkService.getStatus(personId);
    audit({ event: "institutional_person_link_read", correlationId, userId: user.id, personId, status: status.status, httpStatus: 200, durationMs: Date.now() - startedAt });
    return NextResponse.json(
      { success: true, data: status },
      { status: 200, headers: { ...NO_STORE_HEADERS, "X-Correlation-Id": correlationId } },
    );
  } catch (error) {
    if (error instanceof InstitutionalPersonLinkError) {
      const mapped = mapLinkError(error);
      audit({ event: "institutional_person_link_read", correlationId, userId: user.id, personId, code: error.code, httpStatus: mapped.status, durationMs: Date.now() - startedAt });
      return errorResponse(error.code, mapped.message, mapped.status, correlationId);
    }
    audit({ event: "institutional_person_link_read", correlationId, userId: user.id, personId, code: "INTERNAL_ERROR", httpStatus: 500, durationMs: Date.now() - startedAt });
    return errorResponse("INTERNAL_ERROR", "No fue posible consultar la vinculación institucional.", 500, correlationId);
  }
}

export async function POST(request: Request, { params }: Params) {
  const correlationId = resolveCorrelationId(request);
  const startedAt = Date.now();
  const personId = parsePersonId((await params).personId);
  if (!personId) return errorResponse("INVALID_REQUEST", "El identificador de persona no es válido.", 400, correlationId);

  let user: Awaited<ReturnType<typeof requireApiPermission>>;
  try {
    user = await requireApiPermission("manage", "all");
  } catch (error) {
    return authorizationResponse(error, correlationId, startedAt);
  }
  if (!isSiePersonLinkEnabled()) {
    return errorResponse("FEATURE_DISABLED", "La vinculación institucional no está habilitada.", 503, correlationId);
  }
  const rate = consumeRateLimit(`institutional-person-link-write:${user.id}`, 10, 60_000);
  if (!rate.allowed) {
    return errorResponse("RATE_LIMITED", "Demasiadas solicitudes de vinculación. Intenta nuevamente en un minuto.", 429, correlationId, {
      "Retry-After": String(rate.retryAfterSeconds),
    });
  }

  let body: unknown = {};
  const rawBody = await request.text();
  if (rawBody) {
    try {
      body = JSON.parse(rawBody);
    } catch {
      return errorResponse("INVALID_REQUEST", "El cuerpo JSON no es válido.", 400, correlationId);
    }
  }
  const parsed = expectedEpeCodSchema.safeParse(body);
  if (!parsed.success) return errorResponse("INVALID_REQUEST", "La solicitud de vinculación no es válida.", 400, correlationId);

  try {
    const outcome = await institutionalPersonLinkService.link(personId, {
      actorUserId: user.id,
      correlationId,
      expectedEpeCod: parsed.data.expectedEpeCod,
    });
    audit({ event: "institutional_person_link_write", correlationId, userId: user.id, personId, status: outcome.status, httpStatus: 200, durationMs: Date.now() - startedAt });
    return NextResponse.json(
      { success: true, data: outcome },
      { status: 200, headers: { ...NO_STORE_HEADERS, "X-Correlation-Id": correlationId } },
    );
  } catch (error) {
    if (error instanceof InstitutionalPersonLinkError) {
      const mapped = mapLinkError(error);
      audit({ event: "institutional_person_link_write", correlationId, userId: user.id, personId, code: error.code, httpStatus: mapped.status, durationMs: Date.now() - startedAt });
      return errorResponse(error.code, mapped.message, mapped.status, correlationId);
    }
    audit({ event: "institutional_person_link_write", correlationId, userId: user.id, personId, code: "INTERNAL_ERROR", httpStatus: 500, durationMs: Date.now() - startedAt });
    return errorResponse("INTERNAL_ERROR", "No fue posible vincular la identidad institucional.", 500, correlationId);
  }
}

function parsePersonId(value: string): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function resolveCorrelationId(request: Request): string {
  const incoming = request.headers.get("x-correlation-id")?.trim();
  if (incoming && /^[A-Za-z0-9_-]{8,64}$/.test(incoming)) return incoming;
  return randomUUID();
}

function authorizationResponse(error: unknown, correlationId: string, startedAt: number) {
  if (error instanceof ApiAuthorizationError) {
    const code = error.status === 401 ? "UNAUTHENTICATED" : "FORBIDDEN_INTERNAL";
    const message = error.status === 401 ? "Sesión expirada." : "Sin permiso para operar vinculaciones institucionales.";
    audit({ event: "institutional_person_link_auth", correlationId, code, httpStatus: error.status, durationMs: Date.now() - startedAt });
    return errorResponse(code, message, error.status, correlationId);
  }
  audit({ event: "institutional_person_link_auth", correlationId, code: "INTERNAL_ERROR", httpStatus: 500, durationMs: Date.now() - startedAt });
  return errorResponse("INTERNAL_ERROR", "No fue posible procesar la solicitud.", 500, correlationId);
}

function mapLinkError(error: InstitutionalPersonLinkError): { status: number; message: string } {
  const mapping: Record<InstitutionalPersonLinkErrorCode, { status: number; message: string }> = {
    PERSON_NOT_FOUND: { status: 404, message: "No existe una persona local con ese identificador." },
    SIE_PERSON_NOT_FOUND: { status: 404, message: "No se encontró la persona en el maestro institucional de SIE." },
    PERSON_ALREADY_LINKED: { status: 409, message: "La persona local ya está vinculada a otra identidad institucional." },
    SIE_IDENTITY_ALREADY_LINKED: { status: 409, message: "La identidad institucional ya está vinculada a otra persona local." },
    IDENTITY_MISMATCH: { status: 422, message: "Los datos de la persona no coinciden con la identidad institucional." },
    AMBIGUOUS_IDENTITY: { status: 422, message: "La identidad institucional es ambigua; requiere revisión manual." },
    MANUAL_REVIEW_REQUIRED: { status: 422, message: "La vinculación requiere revisión manual." },
    INSTITUTIONAL_RESTRICTION: { status: 422, message: "La situación institucional no permite una vinculación administrativa." },
    UNSUPPORTED_DOCUMENT: { status: 422, message: "El tipo de documento no está soportado para la consulta institucional." },
    SIE_UNAVAILABLE: { status: 503, message: "No fue posible verificar la identidad en SIE." },
    INVALID_RESPONSE: { status: 502, message: "SIE devolvió una respuesta no válida." },
    INVALID_REQUEST: { status: 400, message: "La solicitud de vinculación no es válida." },
    FEATURE_DISABLED: { status: 503, message: "La vinculación institucional no está habilitada." },
    CONFIGURATION_ERROR: { status: 503, message: "La vinculación institucional no está configurada correctamente." },
    RATE_LIMITED: { status: 429, message: "Demasiadas solicitudes de vinculación." },
    FORBIDDEN: { status: 403, message: "Sin permiso para operar vinculaciones institucionales." },
  };
  return mapping[error.code];
}

function errorResponse(
  code: string,
  message: string,
  status: number,
  correlationId: string,
  extraHeaders: Record<string, string> = {},
) {
  return NextResponse.json(
    { success: false, outcome: "ERROR", code, message, correlationId },
    { status, headers: { ...NO_STORE_HEADERS, "X-Correlation-Id": correlationId, ...extraHeaders } },
  );
}

function audit(event: Record<string, unknown>): void {
  try {
    console.info(JSON.stringify(event));
  } catch {
    // El logging nunca debe afectar la respuesta.
  }
}
