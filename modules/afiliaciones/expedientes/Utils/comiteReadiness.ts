export const COMITE_BLOCKED_APPLICATION_STATUSES = ["OBSERVED", "RESOLVED"] as const;

export type ComiteReadinessApplication = {
  status?: string | null;
  affiliateType?: string | null;
  validations?: Array<{
    status?: string | null;
    department?: { code?: string | null } | null;
  }> | null;
  approvals?: Array<{ status?: string | null }> | null;
};

function normalize(value: string | null | undefined): string {
  return String(value ?? "").toUpperCase();
}

export function isReadyForComite(application: ComiteReadinessApplication): boolean {
  const status = normalize(application.status);
  if ((COMITE_BLOCKED_APPLICATION_STATUSES as readonly string[]).includes(status)) {
    return false;
  }

  const isStudent = normalize(application.affiliateType) === "STUDENT";
  const logistica = application.validations?.find(
    (validation) => normalize(validation.department?.code) === "LOGISTICA",
  );
  const asociados = application.validations?.find(
    (validation) => normalize(validation.department?.code) === "ASOCIADOS",
  );

  const logisticaOk = normalize(logistica?.status) === "APPROVED";
  const asociadosOk = normalize(asociados?.status) === "APPROVED";
  const avalesAprobados = application.approvals?.filter(
    (approval) => normalize(approval.status) === "APPROVED",
  ).length ?? 0;
  const avalesListos = isStudent || avalesAprobados >= 2;

  return logisticaOk && asociadosOk && avalesListos;
}
