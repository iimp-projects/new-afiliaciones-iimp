// prisma/seed/auth/data/role-permissions.data.ts

export type RolePermissionMatrix = Record<string, Array<[string, string]>>;

export const rolePermissionsData: RolePermissionMatrix = {
  SUPER_ADMIN: [["manage", "all"]],

  SYSTEM_ADMIN: [
    ["read", "dashboard"],

    ["create", "users"],
    ["read", "users"],
    ["update", "users"],
    ["delete", "users"],
    ["block", "users"],
    ["unlock", "users"],
    ["assign-role", "users"],

    ["create", "roles"],
    ["read", "roles"],
    ["update", "roles"],
    ["assign-permissions", "roles"],

    ["create", "permissions"],
    ["read", "permissions"],

    ["create", "applications"],
    ["read", "applications"],
    ["update", "applications"],
    ["approve", "applications"],
    ["reject", "applications"],
    ["observe", "applications"],
    ["assign", "applications"],
    ["export", "applications"],

    ["upload", "documents"],
    ["read", "documents"],
    ["validate", "documents"],
    ["download", "documents"],

    ["create", "payments"],
    ["read", "payments"],
    ["validate", "payments"],
    ["refund", "payments"],

    ["read", "reports"],
    ["export", "reports"],

    ["read", "quotas"],
    ["export", "quotas"],
    ["sync", "quotas"],
    ["create", "quotas"],

    ["read", "quota-tariffs"],
    ["create", "quota-tariffs"],
    ["update", "quota-tariffs"],
    ["retire", "quota-tariffs"],
    ["import", "quota-tariffs"],
    ["reconcile", "quota-tariffs"],

    ["read", "audit"],

    ["read", "access_control"],
    ["operate", "access_control"],
    ["manage", "access_control"],
    ["export", "access_control"],

    ["send", "notifications"],

    ["read", "configuration"],
    ["update", "configuration"],
  ],

  GERENCIA_GENERAL: [
    ["read", "quotas"],
    ["export", "quotas"],
    ["read", "quota-tariffs"],
  ],

  COMITE_EVALUADOR: [
    ["read", "applications"],
    ["approve", "applications"],
    ["reject", "applications"],
    ["observe", "applications"],
    ["read", "documents"],
    ["validate", "documents"],
    ["download", "documents"],
    ["read", "associates"],
  ],

  VALIDADOR: [
    ["read", "applications"],
    ["approve", "applications"],
    ["reject", "applications"],
    ["read", "documents"],
    ["validate", "documents"],
  ],

  TESORERIA: [
    ["read", "payments"],
    ["validate", "payments"],
    ["refund", "payments"],
    ["read", "reports"],
    ["export", "reports"],
    ["read", "quotas"],
    ["export", "quotas"],
    ["sync", "quotas"],
    ["create", "quotas"],
    ["read", "quota-tariffs"],
    ["create", "quota-tariffs"],
    ["update", "quota-tariffs"],
    ["retire", "quota-tariffs"],
    ["import", "quota-tariffs"],
    ["reconcile", "quota-tariffs"],
  ],

  CONTABILIDAD: [
    ["read", "payments"],
    ["export", "payments"],
    ["read", "reports"],
    ["read", "quotas"],
    ["export", "quotas"],
    ["read", "quota-tariffs"],
  ],

  CAJA: [
    ["create", "payments"],
    ["read", "payments"],
    ["validate", "payments"],
    ["read", "quotas"],
    ["read", "quota-tariffs"],
  ],

  ATENCION_ASOCIADO: [
    ["create", "users"],
    ["read", "users"],
    ["update", "users"],
    ["delete", "users"],
    ["block", "users"],
    ["unlock", "users"],
    ["assign-role", "users"],
    ["read", "applications"],
    ["update", "applications"],
    ["observe", "applications"],
    ["approve", "applications"],
    ["reject", "applications"],
    ["reopen", "applications"],
    ["upload", "documents"],
    ["read", "documents"],
    ["read", "memberships"],
    ["update", "memberships"],
    ["read", "associates"],
    ["update", "associates"],
    ["read", "cards"],
    ["revoke", "cards"],
    ["read", "access_control"],
    ["operate", "access_control"],
    ["read", "alerts"],
    ["read", "quotas"],
  ],

  LOGISTICA: [
    ["read", "applications"],
    ["update", "applications"],
    ["approve", "applications"],
    ["reject", "applications"],
    ["observe", "applications"],
    ["reopen", "applications"],
    ["read", "documents"],
    ["validate", "documents"],
    ["read", "memberships"],
    ["read", "associates"],
    ["read", "access_control"],
    ["operate", "access_control"],
  ],

  OPERACIONES: [
    ["read", "access_control"],
    ["operate", "access_control"],
  ],

  MESA_PARTES: [
    ["upload", "documents"],
    ["read", "documents"],
  ],

  AUDITOR: [
    ["read", "audit"],
    ["export", "audit"],
    ["read", "reports"],
    ["read", "quotas"],
    ["export", "quotas"],
    ["read", "quota-tariffs"],
    ["read", "access_control"],
    ["export", "access_control"],
  ],

  POSTULANTE: [
    ["create", "applications"],
    ["read", "applications"],
    ["submit", "applications"],
    ["upload", "documents"],
    ["read", "documents"],
  ],

  ASOCIADO_ACTIVO: [
    ["read", "documents"],
    ["read", "memberships"],
  ],

  ASOCIADO_ESTUDIANTE: [
    ["read", "documents"],
    ["read", "memberships"],
  ],

  INVITADO: [["read", "dashboard"]],

  LEGAL: [
    ["read", "applications"],
    ["update", "applications"],
    ["approve", "applications"],
    ["reject", "applications"],
    ["observe", "applications"],
    ["reopen", "applications"],
    ["read", "documents"],
    ["validate", "documents"],
  ],
  COMUNICACIONES: [
    ["read", "applications"],
    ["update", "applications"],
    ["approve", "applications"],
    ["reject", "applications"],
    ["observe", "applications"],
    ["reopen", "applications"],
    ["read", "documents"],
    ["validate", "documents"],
  ],
};
