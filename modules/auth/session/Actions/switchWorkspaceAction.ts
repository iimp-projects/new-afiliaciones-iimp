"use server";

import { redirect } from "next/navigation";
import { contextService } from "@/modules/auth/context/service";
import { sessionService } from "@/modules/auth/session/service";

export async function switchWorkspaceAction(roleId: number): Promise<void> {
  const session = await contextService.getCurrentSession();
  if (!session) redirect("/login");

  const user = await contextService.getCurrentUser();
  if (!user || user.status !== "ACTIVE") redirect("/login");

  const targetRole = user.availableRoles?.find((role) => role.id === roleId) ?? null;
  if (!targetRole) throw new Error("No tienes acceso al perfil seleccionado.");

  await sessionService.setActiveRole(session.id, targetRole.id);
  redirect("/intranet");
}
