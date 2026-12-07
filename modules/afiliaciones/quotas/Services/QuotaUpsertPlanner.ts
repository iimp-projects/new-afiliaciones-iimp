import type { QuotaUpsertAction } from "../Models/QuotaModels";

/**
 * Decide la operación de persistencia comparando únicamente la huella financiera.
 * La identidad ya está fijada por sourceKey; un cambio de monto o estado
 * actualiza el mismo registro y nunca crea una cuota nueva.
 */
export function planQuotaUpsert(
  existing: { sourcePayloadHash: string; contractVersion?: string | null } | null,
  incoming: { sourcePayloadHash: string; financial?: unknown },
): QuotaUpsertAction {
  if (!existing) return "INSERTED";
  if (incoming.financial != null) {
    return existing.sourcePayloadHash === incoming.sourcePayloadHash ? "UNCHANGED" : "UPDATED";
  }
  // Una cuota ya enriquecida por v2 no se degrada con una respuesta v1.
  if (existing.contractVersion === "v2") return "UNCHANGED";
  return existing.sourcePayloadHash === incoming.sourcePayloadHash ? "UNCHANGED" : "UPDATED";
}
