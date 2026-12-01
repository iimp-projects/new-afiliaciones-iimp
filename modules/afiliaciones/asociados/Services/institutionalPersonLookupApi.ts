import { z } from "zod";
import {
  institutionalPersonLookupRequestSchema,
  siePersonSituationSchema,
} from "@/modules/afiliaciones/associates-integration/Schemas/SiePersonLookupSchemas";
import type {
  InstitutionalPersonLookupRequest,
  SiePersonSituation,
} from "@/modules/afiliaciones/associates-integration/Models/SiePersonLookup";

export const INSTITUTIONAL_PERSON_LOOKUP_ENDPOINT = "/api/afiliaciones/asociados/personas/consulta";

export type LookupDocumentType = "DNI" | "CE" | "PASSPORT";
export type LookupInput = Omit<InstitutionalPersonLookupRequest, "tipoDocumento"> & {
  tipoDocumento: LookupDocumentType;
};

export type LookupSafePerson = {
  codigo: string;
  tipoDocumento: "DNI" | "CE" | "PASAPORTE";
  nombres: string | null;
  apellidoPaterno: string | null;
  apellidoMaterno: string | null;
  dadoDeBaja: boolean;
  fallecido: boolean;
};

export type InstitutionalPersonLookupBusinessResult =
  | {
      kind: "FOUND";
      correlationId: string;
      person: LookupSafePerson;
      situation: SiePersonSituation;
      message: string;
    }
  | { kind: "NOT_FOUND"; correlationId: string; message: string }
  | { kind: "AMBIGUOUS"; correlationId: string; coincidencias: number; message: string };

export type InstitutionalPersonLookupErrorResult = {
  kind: "ERROR";
  code: string;
  message: string;
  correlationId?: string;
  retryAfterSeconds?: number;
  issues?: { path: string; message: string }[];
  status?: number;
};

export type InstitutionalPersonLookupApiOutcome =
  | InstitutionalPersonLookupBusinessResult
  | InstitutionalPersonLookupErrorResult;

const safePersonSchema = z.object({
  codigo: z.string().min(1),
  tipoDocumento: z.enum(["DNI", "CE", "PASAPORTE"]),
  nombres: z.string().nullable(),
  apellidoPaterno: z.string().nullable(),
  apellidoMaterno: z.string().nullable(),
  dadoDeBaja: z.boolean(),
  fallecido: z.boolean(),
});

const foundResponseSchema = z.object({
  success: z.literal(true),
  outcome: z.literal("FOUND"),
  correlationId: z.string().min(1),
  person: safePersonSchema,
  situation: siePersonSituationSchema,
  message: z.string(),
});

const notFoundResponseSchema = z.object({
  success: z.literal(true),
  outcome: z.literal("NOT_FOUND"),
  correlationId: z.string().min(1),
  message: z.string(),
});

const ambiguousResponseSchema = z.object({
  success: z.literal(true),
  outcome: z.literal("AMBIGUOUS"),
  correlationId: z.string().min(1),
  coincidencias: z.number().int().min(2),
  message: z.string(),
});

const businessResponseSchema = z.discriminatedUnion("outcome", [
  foundResponseSchema,
  notFoundResponseSchema,
  ambiguousResponseSchema,
]);

const errorResponseSchema = z.object({
  success: z.literal(false),
  outcome: z.literal("ERROR"),
  code: z.string().min(1),
  message: z.string().min(1),
  correlationId: z.string().optional(),
  retryable: z.boolean().optional(),
  issues: z
    .array(z.object({ path: z.string(), message: z.string() }))
    .optional(),
});

/**
 * Cliente de navegador. Solo conoce la API interna de Afiliaciones; nunca la
 * URL, credenciales ni token de SIE. No usa localStorage/sessionStorage.
 */
export async function lookupInstitutionalPerson(
  input: LookupInput,
  options: { signal?: AbortSignal } = {},
): Promise<InstitutionalPersonLookupApiOutcome> {
  const request = institutionalPersonLookupRequestSchema.safeParse(input);
  if (!request.success) {
    return {
      kind: "ERROR",
      code: "INVALID_REQUEST",
      message: "La identidad documental no es válida.",
      issues: request.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    };
  }

  let response: Response;
  try {
    response = await fetch(INSTITUTIONAL_PERSON_LOOKUP_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request.data),
      cache: "no-store",
      credentials: "same-origin",
      signal: options.signal,
    });
  } catch (error) {
    if (options.signal?.aborted || (error instanceof Error && error.name === "AbortError")) {
      throw error;
    }
    return {
      kind: "ERROR",
      code: "NETWORK_ERROR",
      message: "No se pudo conectar con el servicio de consulta.",
    };
  }

  const body = await response.json().catch(() => null);

  if (response.ok) {
    const parsed = businessResponseSchema.safeParse(body);
    if (!parsed.success) {
      return {
        kind: "ERROR",
        code: "INVALID_RESPONSE",
        message: "El servicio de consulta devolvió una respuesta no válida.",
        status: response.status,
      };
    }
    if (parsed.data.outcome === "FOUND") {
      return {
        kind: "FOUND",
        correlationId: parsed.data.correlationId,
        person: parsed.data.person,
        situation: parsed.data.situation,
        message: parsed.data.message,
      };
    }
    if (parsed.data.outcome === "NOT_FOUND") {
      return {
        kind: "NOT_FOUND",
        correlationId: parsed.data.correlationId,
        message: parsed.data.message,
      };
    }
    return {
      kind: "AMBIGUOUS",
      correlationId: parsed.data.correlationId,
      coincidencias: parsed.data.coincidencias,
      message: parsed.data.message,
    };
  }

  const footer = errorResponseSchema.safeParse(body);
  if (footer.success) {
    return {
      kind: "ERROR",
      code: footer.data.code,
      message: footer.data.message,
      correlationId: footer.data.correlationId,
      issues: footer.data.issues,
      retryAfterSeconds: parseRetryAfterSeconds(response.headers.get("retry-after")),
      status: response.status,
    };
  }

  return {
    kind: "ERROR",
    code: errorCodeForStatus(response.status),
    message: errorMessageForStatus(response.status),
    retryAfterSeconds: parseRetryAfterSeconds(response.headers.get("retry-after")),
    status: response.status,
  };
}

function parseRetryAfterSeconds(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.max(1, Math.min(60, Math.ceil(seconds)));
  const date = Date.parse(value);
  if (Number.isNaN(date)) return undefined;
  return Math.max(1, Math.min(60, Math.ceil((date - Date.now()) / 1000)));
}

function errorCodeForStatus(status: number): string {
  if (status === 401) return "UNAUTHENTICATED";
  if (status === 403) return "FORBIDDEN_INTERNAL";
  if (status === 429) return "RATE_LIMITED";
  if (status >= 500) return "SERVICE_UNAVAILABLE";
  return "REQUEST_ERROR";
}

function errorMessageForStatus(status: number): string {
  if (status === 401) return "Tu sesión expiró. Vuelve a iniciar sesión.";
  if (status === 403) return "No tienes permiso para consultar el maestro institucional.";
  if (status === 429) return "Se alcanzó el límite de consultas. Espera un momento.";
  if (status >= 500) return "No fue posible consultar el maestro institucional.";
  return "No se pudo completar la consulta.";
}
