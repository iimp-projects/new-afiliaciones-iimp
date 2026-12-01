/**
 * R41 — Verificación post-seed (conteos + integridad + validación de hash de login).
 */
import { PrismaClient, CredentialType } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  const n = async (sql: string): Promise<number> => {
    const rows = (await prisma.$queryRawUnsafe(sql)) as Array<{ n: number }>;
    return Number(rows[0].n);
  };

  const auth = {
    auth_users: await n(`SELECT count(*)::int n FROM auth_users`),
    auth_credentials: await n(`SELECT count(*)::int n FROM auth_credentials`),
    auth_roles: await n(`SELECT count(*)::int n FROM auth_roles`),
    auth_permissions: await n(`SELECT count(*)::int n FROM auth_permissions`),
    auth_role_permissions: await n(`SELECT count(*)::int n FROM auth_role_permissions`),
  };
  const r40 = {
    persons: await n(`SELECT count(*)::int n FROM persons`),
    applications: await n(`SELECT count(*)::int n FROM membership_applications`),
    documents: await n(`SELECT count(*)::int n FROM membership_documents`),
  };
  const dup = {
    users: await n(`SELECT count(*)::int n FROM (SELECT email FROM auth_users GROUP BY email HAVING count(*)>1) x`),
    roles: await n(`SELECT count(*)::int n FROM (SELECT slug FROM auth_roles GROUP BY slug HAVING count(*)>1) x`),
    permissions: await n(`SELECT count(*)::int n FROM (SELECT action, subject FROM auth_permissions GROUP BY action, subject HAVING count(*)>1) x`),
    persons: await n(`SELECT count(*)::int n FROM (SELECT document_type, document_number FROM persons GROUP BY document_type, document_number HAVING count(*)>1) x`),
  };

  // users with valid role + credential
  const usersWithoutRole = await n(`SELECT count(*)::int n FROM auth_users WHERE role_id IS NULL`);
  const usersWithoutCredential = await n(`SELECT count(*)::int n FROM auth_users u WHERE NOT EXISTS (SELECT 1 FROM auth_credentials c WHERE c.user_id=u.id)`);

  // login hash validation for a SUPER_ADMIN
  const superAdmin = await prisma.user.findFirst({
    where: { email: "super_admin.01@iimp.org.pe" },
    include: { role: true, credentials: { where: { type: CredentialType.PASSWORD } } },
  });
  let loginHashValid = false;
  if (superAdmin && superAdmin.credentials[0]) {
    const seedPw = process.env.SEED_USER_PASSWORD ?? "";
    loginHashValid = await bcrypt.compare(seedPw, superAdmin.credentials[0].secret);
  }

  console.log(JSON.stringify({
    auth,
    r40,
    dup,
    usersWithoutRole,
    usersWithoutCredential,
    LOGIN_TEST_USER: superAdmin?.email ?? null,
    LOGIN_TEST_ROLE: superAdmin?.role?.slug ?? null,
    LOGIN_TEST_READY: !!superAdmin && !!superAdmin.credentials[0],
    PASSWORD_HASH_VALID: loginHashValid,
  }));
  await prisma.$disconnect();
}

main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
