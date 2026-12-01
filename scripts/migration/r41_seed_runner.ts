/**
 * R41 — Runner mínimo del seed de seguridad (solo auth).
 * Ejecuta ÚNICAMENTE: permissions, roles, role_permissions, users.
 * NO ejecuta catálogos, datos demo ni system settings.
 */
import { prisma } from "@/lib/prisma";
import { seedPermissions } from "@/prisma/seed/auth/permissions.seed";
import { seedRoles } from "@/prisma/seed/auth/roles.seed";
import { seedRolePermissions } from "@/prisma/seed/auth/role-permissions.seed";
import { seedUsers } from "@/prisma/seed/auth/users.seed";

async function main(): Promise<void> {
  await seedPermissions();
  await seedRoles();
  await seedRolePermissions();
  await seedUsers();
  console.log("R41_SEED_DONE");
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
