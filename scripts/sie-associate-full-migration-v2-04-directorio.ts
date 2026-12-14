/**
 * SIE-ASSOCIATE-FULL-MIGRATION-V2-04 — Cierre: conciliación de Directorio.
 *
 * Valida el total mostrado en el Directorio de Asociados, diferenciando personas
 * únicas de códigos institucionales. READ-ONLY.
 */
import "dotenv/config";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";

const REPORT_DIR = join(process.cwd(), "reports", "sie-associate-full-migration-v2-04");

async function main(): Promise<void> {
  mkdirSync(REPORT_DIR, { recursive: true });
  const prisma = new PrismaClient();
  try {
    const totalPersons = await prisma.person.count({ where: { deletedAt: null } });
    const totalSieRecords = await prisma.sieAssociateRecord.count({ where: { provider: "SIE" } });
    const officialCodes = await prisma.sieAssociateRecord.count({ where: { provider: "SIE", externalCode: { not: "99990004" } } });
    const uniquePersonsWithSie = await prisma.sieAssociateRecord.findMany({ where: { provider: "SIE", personId: { not: null } }, distinct: ["personId"], select: { personId: true } });
    const personsWithVigente = await prisma.sieAssociateRecord.findMany({ where: { provider: "SIE", vigente: true, personId: { not: null } }, distinct: ["personId"], select: { personId: true } });
    const multiCode = await prisma.sieAssociateRecord.groupBy({ by: ["personId"], where: { provider: "SIE", personId: { not: null } }, having: { personId: { _count: { gt: 1 } } } });

    const result = {
      generatedAt: new Date().toISOString(),
      directorio: {
        totalPersonas: totalPersons,
        personasUnicasConCodigoInstitucional: uniquePersonsWithSie.length,
        codigosInstitucionalesOficiales: officialCodes,
        registrosSIE_fisicos: totalSieRecords,
        personasConCodigoVigente: personsWithVigente.length,
        personasSinCodigoVigente: uniquePersonsWithSie.length - personsWithVigente.length,
        personasConMultiplesCodigos: multiCode.length,
      },
      reconciliation: {
        nota: "El Directorio muestra PERSONAS ÚNICAS; los códigos institucionales son 12.320. Una persona puede tener varios códigos (reincorporaciones), por lo que personas únicas < códigos.",
        codigosOficiales_presentes: officialCodes,
        codigosOficiales_esperados: 12320,
        codigos_faltantes: 12320 - officialCodes,
        registrosFisicos_esperados: 12321,
      },
    };

    writeFileSync(join(REPORT_DIR, "directorio-validation.json"), JSON.stringify(result, null, 2), "utf8");
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error(JSON.stringify({ status: "FAILED", message: e instanceof Error ? e.message : String(e) })); process.exit(1); });
