import { prisma } from "@/lib/prisma";

export type IntegrationCorrectionHistoryItem = {
  id: string;
  createdAt: Date;
  userName: string | null;
  reason: string | null;
  changes: Array<{ field: string; label: string; oldValue: string | null; newValue: string | null }>;
};

export async function listIntegrationCorrectionHistory(integrationId: number): Promise<IntegrationCorrectionHistoryItem[]> {
  const logs = await prisma.auditLog.findMany({
    where: { entity: "AssociateIntegration", entityId: String(integrationId), action: "CORRECT_ASSOCIATE_INTEGRATION_DATA" },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: {
      id: true,
      createdAt: true,
      user: { select: { name: true, email: true } },
      newValues: true,
    },
  });
  return logs.map((log) => {
    const values = (log.newValues && typeof log.newValues === "object" && !Array.isArray(log.newValues) ? log.newValues : {}) as {
      reason?: unknown;
      changes?: unknown;
    };
    const changes = Array.isArray(values.changes)
      ? values.changes.filter((change): change is { field: string; label: string; oldValue: string | null; newValue: string | null } => Boolean(change) && typeof change === "object" && "field" in change && "label" in change)
      : [];
    return {
      id: log.id,
      createdAt: log.createdAt,
      userName: log.user?.name ?? log.user?.email ?? null,
      reason: typeof values.reason === "string" ? values.reason : null,
      changes,
    };
  });
}
