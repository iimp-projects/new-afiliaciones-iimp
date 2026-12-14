/**
 * SIE-ASSOCIATE-FULL-MIGRATION-V2-05 — Reconciliación de identidades LOCAL.
 *
 * Explica la diferencia entre SIE (11.654 identidades documentales únicas) y
 * Afiliaciones LOCAL (11.650 personas únicas con código institucional).
 * READ-ONLY.
 */
import "dotenv/config";
import { createHash } from "node:crypto";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";

const REPORT_DIR = join(process.cwd(), "reports", "sie-associate-full-migration-v2-05");
const V2_03_UNIVERSE = join(process.cwd(), "reports", "sie-associate-full-migration-v2-03", "universe-hashed.jsonl");

type URow = { code: string; docType: string; docHash: string; tipo: string; vigente: boolean };

const ENUM_TO_SIE: Record<string, string> = { DNI: "1", CE: "4", PASSPORT: "7", RUC: "6", DIPLOMATIC: "A", NO_DOMICILIADO: "0" };

function sha(value: string): string { return createHash("sha256").update(value).digest("hex"); }
function normalizeDocument(value: string): string { return value.toUpperCase().replace(/[^A-Z0-9]/g, ""); }

async function main(): Promise<void> {
  mkdirSync(REPORT_DIR, { recursive: true });
  const universe = readFileSync(V2_03_UNIVERSE, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l) as URow);

  // Identidades SIE únicas: (docType, docHash).
  const sieIdentities = new Map<string, { docType: string; docHash: string }>();
  for (const r of universe) {
    const key = `${r.docType}|${r.docHash}`;
    if (!sieIdentities.has(key)) sieIdentities.set(key, { docType: r.docType, docHash: r.docHash });
  }

  const prisma = new PrismaClient();
  try {
    const linked = await prisma.sieAssociateRecord.findMany({ where: { provider: "SIE", personId: { not: null } }, select: { personId: true, externalCode: true } });
    const personIds = [...new Set(linked.map((r) => r.personId as number))];
    const persons = await prisma.person.findMany({ where: { id: { in: personIds }, deletedAt: null }, select: { id: true, documentType: true, documentNumber: true } });

    // Persona → identidad SIE (letter|docHash).
    const personIdentity = new Map<number, string>();
    for (const p of persons) {
      const letter = ENUM_TO_SIE[p.documentType];
      if (!letter) continue;
      const hash = sha(`${letter}|${normalizeDocument(p.documentNumber)}`);
      personIdentity.set(p.id, `${letter}|${hash}`);
    }

    const localIdentitySet = new Set(personIdentity.values());
    const localUniquePersons = new Set(linked.map((r) => r.personId)).size;

    // Identidades SIE sin persona local (docType, docHash).
    const sieIdentitiesMissingLocal: Array<{ docType: string; docHash: string }> = [];
    for (const [key, ident] of sieIdentities) {
      if (!localIdentitySet.has(key)) sieIdentitiesMissingLocal.push(ident);
    }

    // Personas locales cuya identidad no está en SIE (no debería ocurrir, pero se verifica).
    const localPersonsNotInSie = [...personIdentity.entries()].filter(([, key]) => !sieIdentities.has(key));

    const result = {
      generatedAt: new Date().toISOString(),
      sie: { uniqueDocumentIdentities: sieIdentities.size },
      local: { uniquePersonsWithCode: localUniquePersons },
      difference: sieIdentities.size - localUniquePersons,
      sieIdentitiesMissingLocal: sieIdentitiesMissingLocal,
      sieIdentitiesMissingLocalCount: sieIdentitiesMissingLocal.length,
      localPersonsNotInSie: localPersonsNotInSie.map(([personId, key]) => ({ personId, identity: key.split("|")[0] })),
      interpretation: {
        note: "SIE 11.654 = identidades documentales únicas (códigos agrupados por TipoDocumento+NumDocumento). LOCAL 11.650 = personas únicas vinculadas. La diferencia NO son solo reincorporaciones: incluye las anomalías históricas y excepciones documentadas.",
      },
    };

    writeFileSync(join(REPORT_DIR, "local-identity-reconciliation.json"), JSON.stringify(result, null, 2), "utf8");
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error(JSON.stringify({ status: "FAILED", message: e instanceof Error ? e.message : String(e) })); process.exit(1); });
