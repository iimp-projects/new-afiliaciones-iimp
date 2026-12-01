/**
 * Regla de exclusión de usuarios/roles de la migración (CAMBIO 4).
 *
 * El sistema nuevo ya administra usuarios, roles, permisos y role_permissions
 * por su cuenta. La migración:
 *   - NO importa usuarios legacy (avst_user/avst_agent).
 *   - NO importa contraseñas ni hashes legacy.
 *   - NO crea/actualiza/elimina usuarios del target.
 *   - Preserva los usuarios y roles de prueba/QA existentes.
 *
 * Sólo reporta inventario y colisiones (email/DNI) para reconciliación humana.
 * Una persona migrada NO es una cuenta de acceso; no se vinculan automáticamente.
 */

import { PrismaClient } from "@prisma/client";
import type { LegacySource } from "./source";

export interface TargetAuthCounts {
  users: number;
  roles: number;
  permissions: number;
  rolePermissions: number;
  testUsersIdentified: number;
}

export interface AuthInventory {
  targetUsersBefore: number;
  targetRolesBefore: number;
  targetPermissionsBefore: number;
  targetRolePermissionsBefore: number;
  testUsersIdentified: number;
  testUsersPreserved: number;
  legacyUsersFound: number;
  legacyUsersSelectedForMigration: number;
  legacyUsersExcluded: number;
  userCollisionsByEmail: number;
  userCollisionsByDocument: number;
  authPasswordsImported: number;
  authUsersCreated: number;
  authUsersUpdated: number;
  authUsersDeleted: number;
}

/** Marcador determinista de usuarios de prueba del seed (DNI 41000000–41000079). */
const SEED_DNI_MIN = "41000000";
const SEED_DNI_MAX = "41000079";

export async function inventoryTargetAuth(prisma: PrismaClient): Promise<TargetAuthCounts> {
  const [users, roles, permissions, rolePermissions, testUsers] = await Promise.all([
    prisma.user.count(),
    prisma.role.count(),
    prisma.permission.count(),
    prisma.rolePermission.count(),
    prisma.user.count({
      where: {
        OR: [
          { person: { documentNumber: { gte: SEED_DNI_MIN, lte: SEED_DNI_MAX } } },
          { person: { documentNumber: "00000000" } },
        ],
      },
    }),
  ]);
  return { users, roles, permissions, rolePermissions, testUsersIdentified: testUsers };
}

export async function analyzeLegacyUsers(source: LegacySource): Promise<{
  found: number;
  emails: string[];
  documentNumbers: string[];
}> {
  const [users, agents, identities] = await Promise.all([
    source.countUsers(),
    source.countAgents(),
    source.fetchLegacyUserIdentities(),
  ]);
  const emails = identities.map((i) => i.email).filter((e): e is string => Boolean(e));
  const documentNumbers = identities.map((i) => i.documentNumber).filter((d): d is string => Boolean(d));
  return { found: users + agents, emails, documentNumbers };
}

export async function computeUserCollisions(
  legacyEmails: string[],
  legacyDocumentNumbers: string[],
  prisma: PrismaClient,
): Promise<{ byEmail: number; byDocument: number }> {
  const legacyEmailSet = new Set(legacyEmails.map((e) => e.toLowerCase()));

  const targetEmails = await prisma.user.findMany({ select: { email: true } });
  const byEmail = targetEmails.filter((u) => legacyEmailSet.has(u.email.toLowerCase())).length;

  const legacyDniSet = new Set(legacyDocumentNumbers.map((d) => d.trim()));
  const targetPersons = await prisma.person.findMany({
    select: { documentNumber: true },
    where: { user: { isNot: null } },
  });
  const byDocument = targetPersons.filter((p) => legacyDniSet.has(p.documentNumber.trim())).length;

  return { byEmail, byDocument };
}

export async function buildAuthInventory(
  target: TargetAuthCounts,
  legacy: { found: number; emails: string[]; documentNumbers: string[] },
  collisions: { byEmail: number; byDocument: number },
): Promise<AuthInventory> {
  return {
    targetUsersBefore: target.users,
    targetRolesBefore: target.roles,
    targetPermissionsBefore: target.permissions,
    targetRolePermissionsBefore: target.rolePermissions,
    testUsersIdentified: target.testUsersIdentified,
    testUsersPreserved: target.testUsersIdentified,
    legacyUsersFound: legacy.found,
    legacyUsersSelectedForMigration: 0,
    legacyUsersExcluded: legacy.found,
    userCollisionsByEmail: collisions.byEmail,
    userCollisionsByDocument: collisions.byDocument,
    authPasswordsImported: 0,
    authUsersCreated: 0,
    authUsersUpdated: 0,
    authUsersDeleted: 0,
  };
}

/** PRECHECK FAIL si se intentara migrar usuarios o importar contraseñas. */
export function assertAuthExclusion(auth: AuthInventory): void {
  if (auth.legacyUsersSelectedForMigration > 0) {
    throw new Error("PRECHECK_FAIL — LEGACY_USERS_SELECTED_FOR_MIGRATION > 0. La migración de usuarios legacy está prohibida.");
  }
  if (auth.authPasswordsImported > 0) {
    throw new Error("PRECHECK_FAIL — AUTH_PASSWORDS_IMPORTED > 0. La importación de contraseñas legacy está prohibida.");
  }
  if (auth.authUsersCreated > 0 || auth.authUsersUpdated > 0 || auth.authUsersDeleted > 0) {
    throw new Error("PRECHECK_FAIL — escritura sobre usuarios del target no permitida.");
  }
}

export type NonTestClassification = "TEST" | "LEGACY_MATCH" | "NEW_SYSTEM" | "UNKNOWN";

export interface NonTestUserRecord {
  emailDomain: string | null;
  matchesLegacyEmail: boolean;
  matchesLegacyDocument: boolean;
  createdAt: string | null;
  roles: string[];
  classification: NonTestClassification;
}

/**
 * Clasificación evidence-based de un usuario no-test:
 *   - coincide con legacy (email o documento) → LEGACY_MATCH
 *   - sin coincidencia + rol + fecha → NEW_SYSTEM (inferido, no probado)
 *   - resto → UNKNOWN
 */
export function classifyNonTestUser(input: {
  matchesLegacyEmail: boolean;
  matchesLegacyDocument: boolean;
  hasRole: boolean;
  hasCreatedAt: boolean;
}): NonTestClassification {
  if (input.matchesLegacyEmail || input.matchesLegacyDocument) return "LEGACY_MATCH";
  if (input.hasRole && input.hasCreatedAt) return "NEW_SYSTEM";
  return "UNKNOWN";
}

/** Reporte READ-ONLY de los usuarios del target que NO son del seed (sanitizado, sin PII completa). */
export async function reportNonTestUsers(
  prisma: PrismaClient,
  legacyEmails: string[],
  legacyDocumentNumbers: string[],
): Promise<NonTestUserRecord[]> {
  const legacyEmailSet = new Set(legacyEmails.map((e) => e.toLowerCase()));
  const legacyDniSet = new Set(legacyDocumentNumbers.map((d) => d.trim()));

  const users = await prisma.user.findMany({
    select: { email: true, createdAt: true, role: { select: { slug: true } }, person: { select: { documentNumber: true } } },
  });

  const records: NonTestUserRecord[] = [];
  for (const u of users) {
    const doc = u.person?.documentNumber ?? null;
    const email = u.email ?? null;
    const seedEvidence =
      doc !== null && ((doc >= SEED_DNI_MIN && doc <= SEED_DNI_MAX) || doc === "00000000");
    if (seedEvidence) continue;

    const matchesLegacyEmail = email !== null && legacyEmailSet.has(email.toLowerCase());
    const matchesLegacyDocument = doc !== null && legacyDniSet.has(doc.trim());

    records.push({
      emailDomain: email ? (email.split("@")[1] ?? null) : null,
      matchesLegacyEmail,
      matchesLegacyDocument,
      createdAt: u.createdAt ? u.createdAt.toISOString() : null,
      roles: u.role ? [u.role.slug] : [],
      classification: classifyNonTestUser({
        matchesLegacyEmail,
        matchesLegacyDocument,
        hasRole: !!u.role,
        hasCreatedAt: !!u.createdAt,
      }),
    });
  }
  return records.sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));
}
