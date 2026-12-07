import { Suspense } from "react";
import { contextService } from "@/modules/auth/context/service";
import { isQuotaCreationEnabled } from "@/modules/afiliaciones/quotas/Config/QuotaCreationConfig";
import { isQuotaTariffsEnabled, isQuotaTariffsWriteEnabled } from "@/modules/afiliaciones/quotas/tariffs/Config/QuotaTariffsConfig";
import { isQuotaFinancialBackfillEnabled, isQuotaFinancialV2Enabled } from "@/modules/afiliaciones/quotas/Config/QuotaFinancialConfig";
import { QuotasWorkspace } from "@/modules/afiliaciones/quotas/Views/QuotasWorkspace";

export const metadata = {
  title: "Cuotas | Intranet IIMP",
};

export default async function CuotasPage() {
  await contextService.requirePermission("read", "quotas");
  const canExport = await contextService.hasPermission("export", "quotas");
  const canCreateQuota = isQuotaCreationEnabled() && await contextService.hasPermission("create", "quotas");
  const tariffsEnabled = isQuotaTariffsEnabled();
  const [canReadTariffs, canCreateTariff, canUpdateTariff, canRetireTariff, canImportTariff, canReconcileTariff] = tariffsEnabled
    ? await Promise.all([
        contextService.hasPermission("read", "quota-tariffs"),
        contextService.hasPermission("create", "quota-tariffs"),
        contextService.hasPermission("update", "quota-tariffs"),
        contextService.hasPermission("retire", "quota-tariffs"),
        contextService.hasPermission("import", "quota-tariffs"),
        contextService.hasPermission("reconcile", "quota-tariffs"),
      ])
    : [false, false, false, false, false, false];
  const financialV2Enabled = isQuotaFinancialV2Enabled();
  const canExecuteBackfill = financialV2Enabled
    && isQuotaFinancialBackfillEnabled()
    && await contextService.hasPermission("sync", "quotas");

  return (
    <div className="h-full">
      <Suspense fallback={<div className="space-y-4"><div className="h-28 animate-pulse rounded-2xl bg-white" /><div className="h-72 animate-pulse rounded-2xl bg-white" /></div>}>
        <QuotasWorkspace
          canExport={canExport}
          canCreateQuota={canCreateQuota}
          tariffAccess={{
            enabled: tariffsEnabled && canReadTariffs,
            canCreate: canCreateTariff,
            canUpdate: canUpdateTariff,
            canRetire: canRetireTariff,
            canImport: canImportTariff,
            canReconcile: canReconcileTariff,
            canExport,
            writeEnabled: isQuotaTariffsWriteEnabled(),
          }}
          financialAccess={{
            enabled: financialV2Enabled,
            canReconcile: financialV2Enabled,
            canBackfill: financialV2Enabled,
            canExecute: canExecuteBackfill,
          }}
        />
      </Suspense>
    </div>
  );
}
