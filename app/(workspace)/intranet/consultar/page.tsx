import { contextService } from "@/modules/auth/context/service";
import { AdminConsultarView } from "@/modules/afiliaciones/quotas/Components/AdminConsultarView";

export const metadata = { title: "Consultar cuotas | Intranet IIMP" };

export default async function ConsultarPage({ searchParams }: { searchParams: Promise<{ payment_restore?: string | string[] }> }) {
  await contextService.requirePermission("read", "quotas");
  const canManageQuotas = await contextService.hasPermission("create", "quotas");
  const params = await searchParams;
  const paymentRestore = Array.isArray(params.payment_restore) ? params.payment_restore[0] : params.payment_restore;
  return <AdminConsultarView canManageQuotas={canManageQuotas} initialRestoreReference={paymentRestore} />;
}
