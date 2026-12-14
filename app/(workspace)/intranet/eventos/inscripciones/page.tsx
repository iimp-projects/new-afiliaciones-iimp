import { Suspense } from "react";
import { contextService } from "@/modules/auth/context/service";
import { EventInscriptionsView } from "@/modules/events/Views/EventInscriptionsView";

export const metadata = {
  title: "Inscripciones a eventos | Intranet IIMP",
};

export default async function EventInscriptionsPage() {
  await contextService.requirePermission("read", "quotas");
  const [canExport, canRetrySie] = await Promise.all([
    contextService.hasPermission("export", "quotas"),
    contextService.hasPermission("sync", "quotas"),
  ]);
  return (
    <div className="h-full">
      <Suspense fallback={<div className="space-y-4"><div className="h-28 animate-pulse rounded-2xl bg-white" /><div className="h-72 animate-pulse rounded-2xl bg-white" /></div>}>
        <EventInscriptionsView canExport={canExport} canRetrySie={canRetrySie} />
      </Suspense>
    </div>
  );
}
