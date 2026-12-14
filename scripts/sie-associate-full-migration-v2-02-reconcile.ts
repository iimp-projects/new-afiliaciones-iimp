/**
 * SIE-ASSOCIATE-FULL-MIGRATION-V2-02 — Conciliación matemática corregida.
 *
 * Resuelve la diferencia de conjuntos SIE vs Afiliaciones usando operaciones de
 * conjuntos exactas (no resta neta), para determinar si faltan 493 o 494 códigos.
 * READ-ONLY: no escribe en ninguna base.
 */
import "dotenv/config";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";

const REPORT_DIR = join(process.cwd(), "reports", "sie-associate-full-migration-v2-02");
const UNIVERSE_PATH = join(process.cwd(), "reports", "sie-associate-full-migration-v2-01", "universe-hashed.jsonl");

type UniverseRow = { code: string; docType: string; docHash: string; tipo: string; vigente: boolean };

function loadUniverse(): UniverseRow[] {
  return readFileSync(UNIVERSE_PATH, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l) as UniverseRow);
}

async function main(): Promise<void> {
  mkdirSync(REPORT_DIR, { recursive: true });
  const universe = loadUniverse();
  const apiCodes = new Set(universe.map((r) => r.code));
  const apiByCode = new Map(universe.map((r) => [r.code, r]));

  const prisma = new PrismaClient();
  try {
    const localRecords = await prisma.sieAssociateRecord.findMany({
      where: { provider: "SIE" },
      select: { externalCode: true, sourceType: true },
    });
    const localCodes = new Set(localRecords.map((r) => r.externalCode));

    const intersection = [...apiCodes].filter((c) => localCodes.has(c));
    const sieMinusLocal = [...apiCodes].filter((c) => !localCodes.has(c)).sort();
    const localMinusSie = [...localCodes].filter((c) => !apiCodes.has(c)).sort();
    const union = new Set([...apiCodes, ...localCodes]);

    const sieMinusLocalByDocType: Record<string, string[]> = {};
    for (const code of sieMinusLocal) {
      const row = apiByCode.get(code);
      const t = row?.docType ?? "?";
      (sieMinusLocalByDocType[t] = sieMinusLocalByDocType[t] ?? []).push(code);
    }

    const result = {
      generatedAt: new Date().toISOString(),
      note: "Conjuntos calculados sobre códigos institucionales (externalCode, provider='SIE').",
      sets: {
        sieTotal: apiCodes.size,
        afiliacionesTotal: localCodes.size,
        intersection: intersection.length,
        sieMinusAfiliaciones: sieMinusLocal.length,
        afiliacionesMinusSie: localMinusSie.length,
        union: union.size,
        sanityCheck: `intersección + (SIE−local) = ${intersection.length + sieMinusLocal.length} (debe ser ${apiCodes.size})`,
      },
      conclusion: {
        localOnlyIncludedInAfiliacionesTotal: true,
        localOnlyCodes: localMinusSie,
        realMissingCodes: sieMinusLocal.length,
        netDifference: apiCodes.size - localCodes.size,
        answer: `Faltan ${sieMinusLocal.length} códigos (SIE − Afiliaciones). La resta neta de ${apiCodes.size - localCodes.size} esconde el registro local-only ${localMinusSie.join(", ")} que está dentro de los ${localCodes.size} locales.`,
        breakdownOf494: {
          insertPerson: 391,
          insertAssociateCode: 102,
          unsupportedDocTypeMissing: (sieMinusLocalByDocType["0"] ?? []).length,
          note: "493 = 391 (INSERT_PERSON) + 102 (INSERT_ASSOCIATE_CODE). El código 494 es de tipo documental '0' (No domiciliado), ausente en local y clasificado UNSUPPORTED_DOCUMENT.",
        },
      },
      sieMinusLocalByDocType_counts: Object.fromEntries(Object.entries(sieMinusLocalByDocType).map(([k, v]) => [k, v.length])),
      sieMinusLocal_byDocType_codes: sieMinusLocalByDocType,
      afiliacionesMinusSieCodes: localMinusSie,
      checks: {
        code08401_in_sieMinusLocal: sieMinusLocal.includes("08401"),
        code08401_present_locally: localCodes.has("08401"),
        code99990004_in_localMinusSie: localMinusSie.includes("99990004"),
        code99990004_in_api: apiCodes.has("99990004"),
      },
    };

    writeFileSync(join(REPORT_DIR, "reconciliation-corrected.json"), JSON.stringify(result, null, 2), "utf8");
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
