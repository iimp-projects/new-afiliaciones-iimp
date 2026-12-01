import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { ApiAuthorizationError, requireApiPermission } from "@/modules/auth/context/api-authorization";
import {
  getSiePersonLookupConfig,
  SiePersonLookupConfigurationError,
  type SiePersonLookupConfig,
} from "@/modules/afiliaciones/associates-integration/Config/SiePersonLookupConfig";
import {
  SiePersonLookupError,
  type SiePersonLookupErrorCode,
} from "@/modules/afiliaciones/associates-integration/Models/SiePersonLookup";
import {
  InstitutionalPersonLookupService,
} from "@/modules/afiliaciones/associates-integration/Services/InstitutionalPersonLookupService";
import { institutionalPersonLookupRequestSchema } from "@/modules/afiliaciones/associates-integration/Schemas/SiePersonLookupSchemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RATE_LIMIT = 30;
const RATE_WINDOW_MS = 60_000;
const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
  Pragma: "no-cache",
  Expires: "0",
};

export async function POST(request: Request) {
  const correlationId = resolveCorrelationId(request);
  const startedAt = Date.now();
  let user: Awaited<ReturnType<typeof requireApiPermission>>;

  try {
    user = await requireApiPermission("update", "associates");
  } catch (error) {
    const durationMs = Date.now() - startedAt;
    if (error instanceof ApiAuthorizationError) {
      const code = error.status === 401 ? "UNAUTHENTICATED" : "FORBIDDEN_INTERNAL";
      const message = error.status === 401 ? "Sesión expirada." : "Sin permiso para consultar el maestro institucional.";
      audit({ event: "institutional_person_lookup", correlationId, httpStatus: error.status, code, durationMs });
      return errorResponse(code, message, error.status, correlationId);
    }
    audit({ event: "institutional_person_lookup", correlationId, httpStatus: 500, code: "INTERNAL_ERROR", durationMs });
    return errorResponse("INTERNAL_ERROR", "No fue posible procesar la consulta institucional.", 500, correlationId);
  }

  let config: SiePersonLookupConfig;
  try {
    config = getSiePersonLookupConfig();
  } catch (error) {
    const durationMs = Date.now() - startedAt;
    if (error instanceof SiePersonLookupConfigurationError) {
      const disabled = error.code === "DISABLED";
      const code = disabled ? "FEATURE_DISABLED" : "CONFIGURATION_ERROR";
      const message = disabled
        ? "La consulta institucional no está habilitada."
        : "La consulta institucional no está configurada correctamente.";
      audit({ event: "institutional_person_lookup", correlationId, userId: user.id, role: user.role.slug, httpStatus: 503, code, durationMs });
      return errorResponse(code, message, 503, correlationId);
    }
    audit({ event: "institutional_person_lookup", correlationId, userId: user.id, role: user.role.slug, httpStatus: 500, code: "INTERNAL_ERROR", durationMs });
    return errorResponse("INTERNAL_ERROR", "No fue posible procesar la consulta institucional.", 500, correlationId);
  }

  const rate = consumeRateLimit(`institutional-person-lookup:${user.id}`, RATE_LIMIT, RATE_WINDOW_MS);
  if (!rate.allowed) {
    const durationMs = Date.now() - startedAt;
    audit({ event: "institutional_person_lookup", correlationId, userId: user.id, role: user.role.slug, httpStatus: 429, code: "RATE_LIMITED", durationMs });
    return errorResponse("RATE_LIMITED", "Demasiadas consultas. Intenta nuevamente en un minuto.", 429, correlationId, true, {
      "Retry-After": String(rate.retryAfterSeconds),
    });
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    const durationMs = Date.now() - startedAt;
    audit({ event: "institutional_person_lookup", correlationId, userId: user.id, role: user.role.slug, httpStatus: 400, code: "INVALID_REQUEST", durationMs });
    return errorResponse("INVALID_REQUEST", "El cuerpo JSON no es válido.", 400, correlationId);
  }

  const parsed = institutionalPersonLookupRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    const durationMs = Date.now() - startedAt;
    audit({ event: "institutional_person_lookup", correlationId, userId: user.id, role: user.role.slug, httpStatus: 400, code: "INVALID_REQUEST", durationMs });
    return NextResponse.json(
      {
        success: false,
        outcome: "ERROR",
        code: "INVALID_REQUEST",
        message: "La solicitud no es válida.",
        correlationId,
        issues: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
      },
      { status: 400, headers: { ...NO_STORE_HEADERS, "X-Correlation-Id": correlationId } },
    );
  }

  try {
    const service = new InstitutionalPersonLookupService({ config });
    const result = await service.lookup(parsed.data, { correlationId });
    const durationMs = Date.now() - startedAt;

    if (result.outcome === "FOUND") {
      audit({
        event: "institutional_person_lookup",
        correlationId,
        userId: user.id,
        role: user.role.slug,
        outcome: "FOUND",
        classification: result.situation.clasificacionIngreso,
        httpStatus: 200,
        durationMs,
      });
      return NextResponse.json(
        {
          success: true,
          outcome: "FOUND",
          correlationId,
          person: {
            codigo: result.person.codigo,
            tipoDocumento: result.person.tipoDocumento,
            nombres: result.person.nombres,
            apellidoPaterno: result.person.apellidoPaterno,
            apellidoMaterno: result.person.apellidoMaterno,
            dadoDeBaja: result.person.dadoDeBaja,
            fallecido: result.person.fallecido,
          },
          situation: result.situation,
          message: result.message,
        },
        { status: 200, headers: { ...NO_STORE_HEADERS, "X-Correlation-Id": correlationId } },
      );
    }

    if (result.outcome === "NOT_FOUND") {
      audit({ event: "institutional_person_lookup", correlationId, userId: user.id, role: user.role.slug, outcome: "NOT_FOUND", httpStatus: 200, durationMs });
      return NextResponse.json(
        { success: true, outcome: "NOT_FOUND", correlationId, message: result.message },
        { status: 200, headers: { ...NO_STORE_HEADERS, "X-Correlation-Id": correlationId } },
      );
    }

    audit({ event: "institutional_person_lookup", correlationId, userId: user.id, role: user.role.slug, outcome: "AMBIGUOUS", httpStatus: 200, durationMs });
    return NextResponse.json(
      { success: true, outcome: "AMBIGUOUS", correlationId, coincidencias: result.coincidencias, message: result.message },
      { status: 200, headers: { ...NO_STORE_HEADERS, "X-Correlation-Id": correlationId } },
    );
  } catch (error) {
    const durationMs = Date.now() - startedAt;
    if (error instanceof SiePersonLookupError) {
      const mapped = mapLookupError(error);
      audit({
        event: "institutional_person_lookup",
        correlationId,
        userId: user.id,
        role: user.role.slug,
        httpStatus: mapped.status,
        code: error.code,
        durationMs,
      });
      return errorResponse(error.code, mapped.message, mapped.status, correlationId, error.retryable, mapped.headers);
    }
    audit({ event: "institutional_person_lookup", correlationId, userId: user.id, role: user.role.slug, httpStatus: 500, code: "INTERNAL_ERROR", durationMs });
    return errorResponse("INTERNAL_ERROR", "No fue posible consultar el maestro institucional.", 500, correlationId);
  }
}

function resolveCorrelationId(request: Request): string {
  const incoming = request.headers.get("x-correlation-id")?.trim();
  if (incoming && /^[A-Za-z0-9_-]{8,64}$/.test(incoming)) return incoming;
  return randomUUID();
}

function errorResponse(
  code: string,
  message: string,
  status: number,
  correlationId: string,
  retryable = false,
  extraHeaders: Record<string, string> = {},
) {
  return NextResponse.json(
    { success: false, outcome: "ERROR", code, message, correlationId, retryable },
    { status, headers: { ...NO_STORE_HEADERS, "X-Correlation-Id": correlationId, ...extraHeaders } },
  );
}

function mapLookupError(error: SiePersonLookupError): {
  status: number;
  message: string;
  headers?: Record<string, string>;
} {
  const retryAfterSeconds = error.retryAfterMs === undefined
    ? 60
    : Math.min(60, Math.max(1, Math.ceil(error.retryAfterMs / 1000)));
  const mapping: Record<SiePersonLookupErrorCode, { status: number; message: string; headers?: Record<string, string> }> = {
    FEATURE_DISABLED: { status: 503, message: "La consulta institucional no está habilitada." },
    CONFIGURATION_ERROR: { status: 503, message: "La consulta institucional no está configurada correctamente." },
    INVALID_REQUEST: { status: 400, message: "La solicitud no es válida." },
    SIE_AUTHENTICATION: { status: 502, message: "No fue posible autenticar la consulta con SIE." },
    SIE_FORBIDDEN: { status: 502, message: "SIE rechazó la consulta por permisos." },
    SIE_BAD_REQUEST: { status: 502, message: "SIE rechazó la solicitud de consulta." },
    SIE_ENDPOINT_NOT_FOUND: { status: 502, message: "El endpoint de consulta de SIE no está disponible en la URL configurada." },
    SIE_RATE_LIMITED: {
      status: 429,
      message: "SIE limitó temporalmente las consultas.",
      headers: { "Retry-After": String(retryAfterSeconds) },
    },
    SIE_SERVER_ERROR: { status: 502, message: "SIE no está disponible en este momento." },
    SIE_TIMEOUT: { status: 504, message: "SIE no respondió a tiempo." },
    SIE_CONNECTION: { status: 502, message: "No fue posible conectar con SIE." },
    SIE_INVALID_RESPONSE: { status: 502, message: "SIE devolvió una respuesta no válida." },
    SIE_UNAVAILABLE: { status: 503, message: "SIE no está disponible en este momento." },
  };
  return mapping[error.code];
}

function audit(event: Record<string, unknown>): void {
  try {
    console.info(JSON.stringify(event));
  } catch {
    // Nunca dejar que el logging afecte la respuesta.
  }
}
