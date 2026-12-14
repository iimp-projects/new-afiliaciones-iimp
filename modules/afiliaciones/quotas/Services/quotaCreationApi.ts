import type { QuotaCreationPreview, QuotaCreationResult } from "../Models/QuotaCreation";

export class QuotaCreationApiError extends Error {
  public constructor(
    message: string,
    public readonly code: string,
    public readonly status: number,
    public readonly correlationId?: string,
  ) {
    super(message);
    this.name = "QuotaCreationApiError";
  }
}

export async function previewQuotaCreation(personId: number, signal?: AbortSignal): Promise<QuotaCreationPreview> {
  const response = await fetch(`/api/afiliaciones/quotas/associates/${personId}/new-quota`, {
    method: "GET",
    signal,
    cache: "no-store",
  });
  const payload = await readPayload(response);
  if (!response.ok || !payload?.success) {
    throw toError(payload, response.status);
  }
  return payload.data as QuotaCreationPreview;
}

export type QuotaLocalCreatePayload = {
  concept?: "CUOTA" | "INSCRIPCION";
  year?: number;
  quotaNumber?: number;
  amount?: number | string;
  currency?: "S/" | "US$";
  periodStart?: string | null;
  periodEnd?: string | null;
  membershipType?: string;
};

export async function createQuota(personId: number, idempotencyKey: string, extra: QuotaLocalCreatePayload = {}): Promise<QuotaCreationResult> {
  const response = await fetch(`/api/afiliaciones/quotas/associates/${personId}/new-quota`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ idempotencyKey, ...extra }),
    cache: "no-store",
  });
  const payload = await readPayload(response);
  if (!response.ok || !payload?.success) {
    throw toError(payload, response.status);
  }
  return payload.data as QuotaCreationResult;
}

async function readPayload(response: Response): Promise<Record<string, unknown> | null> {
  try {
    const value = await response.json();
    return value && typeof value === "object" ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function toError(payload: Record<string, unknown> | null, status: number): QuotaCreationApiError {
  return new QuotaCreationApiError(
    typeof payload?.message === "string" ? payload.message : "No fue posible crear la cuota.",
    typeof payload?.code === "string" ? payload.code : "REQUEST_FAILED",
    status,
    typeof payload?.correlationId === "string" ? payload.correlationId : undefined,
  );
}
