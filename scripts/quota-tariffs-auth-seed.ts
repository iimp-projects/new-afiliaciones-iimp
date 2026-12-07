import "dotenv/config";
import { prisma } from "@/lib/prisma";
import { seedPermissions } from "../prisma/seed/auth/permissions.seed";
import { seedRolePermissions } from "../prisma/seed/auth/role-permissions.seed";

/**
 * Aplica únicamente el catálogo de permisos y la matriz rol-permiso.
 * No toca usuarios, credenciales ni catálogos funcionales.
 */
async function main() {
  await seedPermissions();
  await seedRolePermissions();
}

main()
  .catch((error) => {
    console.error("[quota-tariffs-auth-seed] Falló la aplicación de permisos.");
    if (error instanceof Error) console.error(error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
