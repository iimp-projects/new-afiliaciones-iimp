import { z } from "zod";

const linkRecordSchema = z.object({
  id: z.number().int(),
  personId: z.number().int(),
  epeCod: z.string().min(1),
  linkedAt: z.string().min(1),
  lastVerifiedAt: z.string().nullable(),
  source: z.string().min(1),
  linkedByUserId: z.number().int().nullable(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

const statusSchema = z.object({
  success: z.literal(true),
  data: z.object({
    status: z.enum(["LINKED", "PENDING", "REVIEW_REQUIRED"]),
    link: linkRecordSchema.nullable(),
    reviewRequired: z.boolean(),
    reasons: z.array(z.string()),
    internalCode: z.string().nullable(),
    institutionalCode: z.string().nullable(),
  }),
});

const writeSchema = z.object({
  success: z.literal(true),
  data: z.object({
    status: z.enum(["LINKED", "ALREADY_LINKED"]),
    link: linkRecordSchema,
  }),
});

const errorSchema = z.object({
  success: z.literal(false),
  outcome: z.literal("ERROR"),
  code: z.string().min(1),
  message: z.string().min(1),
  correlationId: z.string().optional(),
});

export type InstitutionalPersonLinkView = z.infer<typeof statusSchema>["data"];
export type InstitutionalPersonLinkRecordView = z.infer<typeof linkRecordSchema>;

export type InstitutionalPersonLinkReadResult =
  | { kind: "OK"; data: InstitutionalPersonLinkView }
  | { kind: "ERROR"; code: string; message: string; correlationId?: string; status?: number };

export type InstitutionalPersonLinkWriteResult =
  | { kind: "OK"; status: "LINKED" | "ALREADY_LINKED"; link: InstitutionalPersonLinkRecordView }
  | { kind: "ERROR"; code: string; message: string; correlationId?: string; status?: number };

export async function getInstitutionalPersonLink(
  personId: number,
  options: { signal?: AbortSignal } = {},
): Promise<InstitutionalPersonLinkReadResult> {
  return requestLink(personId, { method: "GET", signal: options.signal }) as Promise<InstitutionalPersonLinkReadResult>;
}

export async function createInstitutionalPersonLink(
  personId: number,
  expectedEpeCod?: string,
  options: { signal?: AbortSignal } = {},
): Promise<InstitutionalPersonLinkWriteResult> {
  return requestLink(personId, {
    method: "POST",
    signal: options.signal,
    body: JSON.stringify(expectedEpeCod ? { expectedEpeCod } : {}),
  }) as Promise<InstitutionalPersonLinkWriteResult>;
}

async function requestLink(
  personId: number,
  init: RequestInit,
): Promise<InstitutionalPersonLinkReadResult | InstitutionalPersonLinkWriteResult> {
  let response: Response;
  try {
    response = await fetch(`/api/afiliaciones/asociados/person/${personId}/vinculacion-sie`, {
      ...init,
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      credentials: "same-origin",
    });
  } catch (error) {
    if (init.signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
    return { kind: "ERROR", code: "NETWORK_ERROR", message: "No fue posible conectar con el servicio de vinculación." };
  }

  const body = await response.json().catch(() => null);
  if (response.ok) {
    if (init.method === "GET") {
      const parsed = statusSchema.safeParse(body);
      if (!parsed.success) {
        return { kind: "ERROR", code: "INVALID_RESPONSE", message: "El servicio devolvió una respuesta no válida.", status: response.status };
      }
      return { kind: "OK", data: parsed.data.data };
    }
    const parsed = writeSchema.safeParse(body);
    if (!parsed.success) {
      return { kind: "ERROR", code: "INVALID_RESPONSE", message: "El servicio devolvió una respuesta no válida.", status: response.status };
    }
    return { kind: "OK", status: parsed.data.data.status, link: parsed.data.data.link };
  }

  const parsed = errorSchema.safeParse(body);
  if (parsed.success) {
    return {
      kind: "ERROR",
      code: parsed.data.code,
      message: parsed.data.message,
      correlationId: parsed.data.correlationId,
      status: response.status,
    };
  }
  return {
    kind: "ERROR",
    code: errorCodeForStatus(response.status),
    message: "No fue posible completar la operación de vinculación.",
    status: response.status,
  };
}

function errorCodeForStatus(status: number): string {
  if (status === 401) return "UNAUTHENTICATED";
  if (status === 403) return "FORBIDDEN_INTERNAL";
  if (status === 429) return "RATE_LIMITED";
  if (status >= 500) return "SERVICE_UNAVAILABLE";
  return "REQUEST_ERROR";
}
