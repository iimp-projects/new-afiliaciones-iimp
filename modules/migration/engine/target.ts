/**
 * Validación READ-ONLY del target: nombre de BD, compatibilidad de schema
 * (migraciones aplicadas) y presencia de catálogos obligatorios. No escribe.
 */

import { PrismaClient } from "@prisma/client";
import { parseDbUrl } from "./config";
import type { TargetCheck } from "./precheck";
import type { WriterCatalogs } from "./writer";

const EXPECTED_MIGRATIONS = 34;

/** Resuelve por código estable (no por id asumido) los catálogos que usa el writer. */
export async function resolveWriterCatalogs(prisma: PrismaClient): Promise<WriterCatalogs> {
  const addressType = await prisma.addressType.findFirst({ where: { code: "HOME" } });
  const requiredDepartments = await prisma.membershipDepartment.findMany({
    where: { isRequired: true },
    select: { id: true, code: true },
    orderBy: { displayOrder: "asc" },
  });
  return {
    addressTypeId: addressType?.id ?? null,
    requiredDepartments,
  };
}

export async function validateTarget(prisma: PrismaClient, targetDatabaseUrl: string): Promise<TargetCheck> {
  const database = parseDbUrl(targetDatabaseUrl).database;

  const migrationRows = await prisma.$queryRawUnsafe<Array<{ n: number }>>(
    "SELECT count(*)::int AS n FROM _prisma_migrations",
  );
  const schemaCompatible = (migrationRows[0]?.n ?? 0) === EXPECTED_MIGRATIONS;

  const requiredCatalogs: Array<{ catalog: string; present: boolean }> = [
    { catalog: "countries", present: (await prisma.country.count({ where: { isoCode: "PER" } })) > 0 },
    { catalog: "departments", present: (await prisma.department.count()) > 0 },
    { catalog: "provinces", present: (await prisma.province.count()) > 0 },
    { catalog: "districts", present: (await prisma.district.count()) > 0 },
    { catalog: "universities", present: (await prisma.university.count()) > 0 },
    { catalog: "specialties", present: (await prisma.specialty.count()) > 0 },
    { catalog: "address_types", present: (await prisma.addressType.count()) > 0 },
    { catalog: "membership_departments", present: (await prisma.membershipDepartment.count()) > 0 },
    { catalog: "roles(VALIDADOR)", present: (await prisma.role.count({ where: { slug: "VALIDADOR" } })) > 0 },
  ];

  return {
    database,
    schemaCompatible,
    requiredCatalogs,
    ok: schemaCompatible && requiredCatalogs.every((c) => c.present),
  };
}
