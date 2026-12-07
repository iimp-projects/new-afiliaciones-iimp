import { AssociateIntegrationStatus, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { AssociateRequestPayloadSnapshot } from "../Models/AssociateIntegration";

export type HistoricalSnapshotCategory =
  | "SYNCED_ALREADY"
  | "FREE"
  | "NEVER_SENT"
  | "PRE_DISPATCH_FAILED"
  | "IN_FLIGHT"
  | "RETRYABLE_SENT"
  | "FAILED_SENT";

export type HistoricalSnapshotClassification = {
  category: HistoricalSnapshotCategory;
  hasOperation: boolean;
  totalMinor: number;
  requiresReconciliation: boolean;
  canPrepareWithContract: boolean;
  reason: string;
};

export type HistoricalDiagnosticInput = {
  status: AssociateIntegrationStatus;
  attempts: number;
  attemptHistoryCount: number;
  requestPayloadSnapshot: AssociateRequestPayloadSnapshot;
};

/**
 * Clasificación puramente local del outbox histórico. No envía nada al SIE ni
 * modifica snapshots: solo indica qué es seguro hacer con cada registro.
 */
export function classifyHistoricalSnapshot(input: HistoricalDiagnosticInput): HistoricalSnapshotClassification {
  const snapshot = input.requestPayloadSnapshot;
  const services = Array.isArray(snapshot?.servicios) ? snapshot.servicios : [];
  const totalMinor = services.reduce((acc, item) => acc + Math.round((Number(item.monto) || 0) * 100), 0);
  const hasOperation = snapshot?.Operacion === "PAGO_PASARELA" || snapshot?.Operacion === "PAGO_MANUAL";
  const base = { hasOperation, totalMinor };

  if (input.status === AssociateIntegrationStatus.SYNCED) {
    return { ...base, category: "SYNCED_ALREADY", requiresReconciliation: false, canPrepareWithContract: hasOperation || totalMinor === 0, reason: "Operación ya sincronizada; no debe reenviarse." };
  }
  if (totalMinor === 0) {
    return { ...base, category: "FREE", requiresReconciliation: false, canPrepareWithContract: true, reason: "Operación gratuita sin Operacion/Pago; reconciliar por GET estado antes de reintentar." };
  }
  if (input.status === AssociateIntegrationStatus.PROCESSING) {
    return { ...base, category: "IN_FLIGHT", requiresReconciliation: true, canPrepareWithContract: false, reason: "En proceso; reconciliar estado antes de cualquier reenvío." };
  }
  if (input.status === AssociateIntegrationStatus.RETRYABLE) {
    return { ...base, category: "RETRYABLE_SENT", requiresReconciliation: true, canPrepareWithContract: hasOperation, reason: "Envío previo con resultado incierto; reconciliar y reutilizar el mismo NumeroOperacion." };
  }
  if (input.status === AssociateIntegrationStatus.PENDING && input.attempts === 0 && input.attemptHistoryCount === 0) {
    const canPrepare = hasOperation;
    return { ...base, category: "NEVER_SENT", requiresReconciliation: !canPrepare, canPrepareWithContract: canPrepare, reason: canPrepare ? "Nunca enviada; puede despacharse con el snapshot congelado." : "Nunca enviada pero sin Operacion/Pago; requiere recomposición controlada antes de enviar." };
  }
  if (input.status === AssociateIntegrationStatus.FAILED && input.attempts === 0 && input.attemptHistoryCount === 0) {
    return { ...base, category: "PRE_DISPATCH_FAILED", requiresReconciliation: false, canPrepareWithContract: hasOperation, reason: "Fallo previo al despacho; recuperable con validación explícita." };
  }
  return { ...base, category: "FAILED_SENT", requiresReconciliation: true, canPrepareWithContract: hasOperation, reason: "Intento enviado con fallo definitivo o ambiguo; revisar antes de cualquier acción." };
}

export type HistoricalDiagnosticReport = {
  total: number;
  byCategory: Record<HistoricalSnapshotCategory, number>;
  requiringAttention: number;
  samples: Array<{ integrationId: number; applicationId: number; status: string; category: HistoricalSnapshotCategory; reason: string }>;
};

export class AssociateSnapshotHistoricalDiagnosticService {
  constructor(private readonly db: PrismaClient = prisma) {}

  async preview(limit = 500): Promise<HistoricalDiagnosticReport> {
    const rows = await this.db.associateIntegration.findMany({
      orderBy: { id: "asc" },
      take: Math.max(1, Math.min(limit, 5_000)),
      select: {
        id: true,
        applicationId: true,
        status: true,
        attempts: true,
        requestPayloadSnapshot: true,
        _count: { select: { attemptHistory: true } },
      },
    });
    const byCategory = emptyCategories();
    const samples: HistoricalDiagnosticReport["samples"] = [];
    let requiringAttention = 0;
    for (const row of rows) {
      const classification = classifyHistoricalSnapshot({
        status: row.status,
        attempts: row.attempts,
        attemptHistoryCount: row._count.attemptHistory,
        requestPayloadSnapshot: row.requestPayloadSnapshot as unknown as AssociateRequestPayloadSnapshot,
      });
      byCategory[classification.category] += 1;
      if (classification.requiresReconciliation) requiringAttention += 1;
      if (classification.requiresReconciliation || classification.category === "NEVER_SENT" || classification.category === "PRE_DISPATCH_FAILED") {
        samples.push({ integrationId: row.id, applicationId: row.applicationId, status: row.status, category: classification.category, reason: classification.reason });
      }
    }
    return { total: rows.length, byCategory, requiringAttention, samples };
  }
}

function emptyCategories(): Record<HistoricalSnapshotCategory, number> {
  return { SYNCED_ALREADY: 0, FREE: 0, NEVER_SENT: 0, PRE_DISPATCH_FAILED: 0, IN_FLIGHT: 0, RETRYABLE_SENT: 0, FAILED_SENT: 0 };
}
