export type AccessWorkspace = "associate" | "institutional";

export const ASSOCIATE_ROLE_SLUGS = new Set(["ASOCIADO_ACTIVO", "ASOCIADO_ESTUDIANTE"]);

/**
 * Roles internos que nunca deben tratarse como afiliados aunque la cuenta
 * conserves `User.type = AFFILIATE` por su origen como asociado.
 */
export const STAFF_ROLE_SLUGS = new Set([
  "SUPER_ADMIN",
  "SYSTEM_ADMIN",
  "GERENCIA_GENERAL",
  "SECRETARIA_GENERAL",
  "COMITE_EVALUADOR",
  "LOGISTICA",
  "OPERACIONES",
  "TESORERIA",
  "CONTABILIDAD",
  "CAJA",
  "LEGAL",
  "COMUNICACIONES",
  "ATENCION_ASOCIADO",
  "MESA_PARTES",
  "VALIDADOR",
  "AUDITOR",
  "INVITADO",
]);

export function roleMatchesWorkspace(roleSlug: string, workspace: AccessWorkspace): boolean {
  const isAssociateRole = ASSOCIATE_ROLE_SLUGS.has(roleSlug);
  return workspace === "associate" ? isAssociateRole : !isAssociateRole;
}
