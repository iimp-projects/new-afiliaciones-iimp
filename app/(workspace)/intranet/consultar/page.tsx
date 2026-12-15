import { contextService } from "@/modules/auth/context/service";
import { AdminConsultarView } from "@/modules/afiliaciones/quotas/Components/AdminConsultarView";

export const metadata = { title: "Consultar cuotas | Intranet IIMP" };

export default async function ConsultarPage() {
  await contextService.requirePermission("read", "quotas");
  const canManageQuotas = await contextService.hasPermission("create", "quotas");
  return <AdminConsultarView canManageQuotas={canManageQuotas} />;
}
