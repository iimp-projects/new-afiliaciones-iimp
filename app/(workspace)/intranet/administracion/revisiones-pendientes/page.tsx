import { contextService } from "@/modules/auth/context/service";
import { PendingReviewsView } from "@/modules/afiliaciones/expedientes/Views/PendingReviewsView";

export const metadata = {
  title: "Revisiones pendientes | Intranet IIMP",
};

export default async function PendingReviewsPage() {
  await contextService.requirePermission("read", "applications");
  return (
    <div className="h-full">
      <PendingReviewsView />
    </div>
  );
}
