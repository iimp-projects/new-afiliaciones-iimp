import type {
  TariffCurrency,
  TariffHistoryEntry,
  TariffImportExecution,
  TariffImportPreview,
  TariffListQuery,
  TariffListResult,
  TariffReconciliationReport,
  TariffYearConfig,
} from "../Models/QuotaTariff";

export class TariffApiError extends Error {
  public constructor(
    message: string,
    public readonly code: string | null,
    public readonly status: number,
  ) {
    super(message);
    this.name = "TariffApiError";
  }
}

type ApiEnvelope<T> = { success: boolean; data?: T; message?: string; code?: string; details?: Array<{ path: string; message: string }> };

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    cache: "no-store",
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  let body: ApiEnvelope<T> | null = null;
  try {
    body = (await response.json()) as ApiEnvelope<T>;
  } catch {
    body = null;
  }
  if (!response.ok || !body?.success) {
    const detail = body?.details?.map((item) => item.message).join(" ");
    throw new TariffApiError(body?.message || detail || `No se pudo completar la operación (HTTP ${response.status}).`, body?.code ?? null, response.status);
  }
  return body.data as T;
}

export function fetchTariffs(query: Partial<TariffListQuery> = {}): Promise<TariffListResult> {
  const params = new URLSearchParams();
  params.set("page", String(query.page ?? 1));
  params.set("pageSize", String(query.pageSize ?? 10));
  if (query.year != null) params.set("year", String(query.year));
  if (query.status) params.set("status", query.status);
  if (query.currency) params.set("currency", query.currency);
  if (query.search) params.set("search", query.search);
  return request<TariffListResult>(`/api/afiliaciones/quotas/tariffs?${params.toString()}`);
}

export type YearTariffPayload = {
  year: number;
  activo: string;
  colaborador: string | null;
  estudiante: string;
  currency: TariffCurrency;
  reason?: string;
  expectedUpdatedAt?: string;
};

export function createTariffYear(payload: YearTariffPayload): Promise<TariffYearConfig> {
  return request<TariffYearConfig>("/api/afiliaciones/quotas/tariffs", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateTariffYear(year: number, payload: YearTariffPayload): Promise<TariffYearConfig> {
  return request<TariffYearConfig>(`/api/afiliaciones/quotas/tariffs/year/${year}`, {
    method: "PUT",
    body: JSON.stringify({ ...payload, year }),
  });
}

export function retireTariffYear(year: number, reason: string): Promise<TariffYearConfig> {
  return request<TariffYearConfig>(`/api/afiliaciones/quotas/tariffs/year/${year}/retire`, {
    method: "POST",
    body: JSON.stringify({ reason }),
  });
}

export function fetchTariffHistory(year: number): Promise<TariffHistoryEntry[]> {
  return request<TariffHistoryEntry[]>(`/api/afiliaciones/quotas/tariffs/year/${year}/history`);
}

export function previewTariffImport(): Promise<TariffImportPreview> {
  return request<TariffImportPreview>("/api/afiliaciones/quotas/tariffs/import/preview", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export function executeTariffImport(reason?: string): Promise<TariffImportExecution> {
  return request<TariffImportExecution>("/api/afiliaciones/quotas/tariffs/import/execute", {
    method: "POST",
    body: JSON.stringify({ confirm: true, reason }),
  });
}

export function fetchTariffReconciliation(): Promise<TariffReconciliationReport> {
  return request<TariffReconciliationReport>("/api/afiliaciones/quotas/tariffs/reconciliation");
}
