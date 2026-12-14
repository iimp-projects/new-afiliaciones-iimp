import { Suspense } from "react";
import { contextService } from "@/modules/auth/context/service";
import { getAssociatesApiConfig } from "@/modules/afiliaciones/associates-integration/Config/AssociatesApiConfig";
import { EventSieView } from "@/modules/events/Views/EventSieView";

export const metadata = {
  title: "SIE de eventos | Intranet IIMP",
};

function institutionalIntegrationAvailable(): boolean {
  try {
    getAssociatesApiConfig();
    return true;
  } catch {
    return false;
  }
}

export default async function EventSiePage() {
  await contextService.requirePermission("read", "quotas");
  return (
    <div className="h-full">
      <Suspense fallback={<div className="space-y-4"><div className="h-28 animate-pulse rounded-2xl bg-white" /><div className="h-72 animate-pulse rounded-2xl bg-white" /></div>}>
        <EventSieView integrationAvailable={institutionalIntegrationAvailable()} />
      </Suspense>
    </div>
  );
}
