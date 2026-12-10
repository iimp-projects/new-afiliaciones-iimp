import { contextService } from "@/modules/auth/context/service";
import { fetchAsociadosAction } from "@/modules/afiliaciones/asociados/Actions/asociados.actions";
import { getDirectoryInstitutionalMetrics } from "@/modules/afiliaciones/asociados/Services/asociadosMetrics";
import { AsociadosWorkspace } from "@/modules/afiliaciones/asociados/Views/AsociadosWorkspace.tsx"; // Ojo, sin .tsx al final
import { isSiePersonLookupAvailable } from "@/modules/afiliaciones/associates-integration/Config/SiePersonLookupConfig";
import { isSiePersonLinkEnabled } from "@/modules/afiliaciones/associates-integration/Config/SiePersonLinkConfig";
import { paymentConfig } from "@/modules/afiliaciones/payments/Config/PaymentConfig";
import { isQuotaCreationEnabled } from "@/modules/afiliaciones/quotas/Config/QuotaCreationConfig";

export const metadata = {
  title: "Directorio de Asociados | Intranet IIMP",
};

export default async function AsociadosPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; q?: string; type?: string; sort?: string; gender?: string; country?: string; university?: string; company?: string; status?: string; from?: string; to?: string; estado?: string; inactivos?: string; pendiente?: string; finDesde?: string; finHasta?: string }>;
}) {
  await contextService.requirePermission("read", "associates");
  const currentUser = await contextService.requireAuth();
  const canReadMemberships = await contextService.hasPermission("read", "memberships");
  const canUpdateAssociateData = await contextService.hasPermission("update", "associates");
  const canReadCards = await contextService.hasPermission("read", "cards");
  const canExport = await contextService.hasPermission("read", "documents");
  const canCreateQuota = isQuotaCreationEnabled() && await contextService.hasPermission("create", "quotas");
  const institutionalLinkEnabled = isSiePersonLinkEnabled();
  const institutionalLinkLookupAvailable = isSiePersonLookupAvailable();
  const canReadInstitutionalLink = institutionalLinkEnabled
    && await contextService.hasPermission("read", "associates");
  const canWriteInstitutionalLink = institutionalLinkEnabled
    && institutionalLinkLookupAvailable
    && await contextService.hasPermission("manage", "all");

  const resolvedParams = await searchParams;
  const page = Math.max(1, Number(resolvedParams.page) || 1);
  const query = resolvedParams.q || "";
  const membershipType = resolvedParams.type || "ALL";
  const sort = resolvedParams.sort || "desc";

  const result = await fetchAsociadosAction({
    page,
    pageSize: 8,
    search: query,
    membershipType,
    sort,
    gender: resolvedParams.gender,
    country: resolvedParams.country,
    university: resolvedParams.university,
    company: resolvedParams.company,
    status: resolvedParams.status,
    from: resolvedParams.from,
    to: resolvedParams.to,
    estado: resolvedParams.estado,
    inactivos: resolvedParams.inactivos,
    pendiente: resolvedParams.pendiente,
    finDesde: resolvedParams.finDesde,
    finHasta: resolvedParams.finHasta,
  });
  const { data, total } = result;
  const loadError = result.success === false ? (result.message ?? "No se pudo cargar el directorio de asociados.") : null;

  const metrics = await getDirectoryInstitutionalMetrics();

  return (
    <div className="h-full">
      <AsociadosWorkspace
        initialData={data || []}
        total={total || 0}
        totalCodigos={metrics.codigosInstitucionales}
        currentPage={page}
        query={query}
        membershipType={membershipType}
        currentEstado={resolvedParams.estado === "ACTIVE" || resolvedParams.estado === "INACTIVE" ? resolvedParams.estado : "ALL"}
        sort={sort}
        canResetSandboxPayments={paymentConfig.environment === "TEST" && currentUser.role.slug === "SUPER_ADMIN"}
        canReadMemberships={canReadMemberships}
        canUpdateAssociateData={canUpdateAssociateData}
        canReadCards={canReadCards}
        canExport={canExport}
        canCreateQuota={canCreateQuota}
        canReadInstitutionalLink={canReadInstitutionalLink}
        canWriteInstitutionalLink={canWriteInstitutionalLink}
        institutionalLinkEnabled={institutionalLinkEnabled}
        loadError={loadError}
      />
    </div>
  );
}
