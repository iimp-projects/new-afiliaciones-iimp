/**
 * SIE-ASSOCIATE-FULL-MIGRATION-V2-03 — Análisis de deriva de estado y excepciones.
 *
 * READ-ONLY. Usa la foto hasheada del universo (V2-03) y la base local para
 * clasificar la deriva institucional (p.ej. A→X) y consolidar las excepciones.
 */
import "dotenv/config";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";

const REPORT_DIR = join(process.cwd(), "reports", "sie-associate-full-migration-v2-03");
const UNIVERSE_PATH = join(REPORT_DIR, "universe-hashed.jsonl");

type URow = { code: string; docType: string; docHash: string; tipo: string; vigente: boolean };

function loadUniverse(): Map<string, URow> {
  return new Map(readFileSync(UNIVERSE_PATH, "utf8").split(/\r?\n/).filter(Boolean).map((l) => {
    const r = JSON.parse(l) as URow;
    return [r.code, r];
  }));
}

async function main(): Promise<void> {
  mkdirSync(REPORT_DIR, { recursive: true });
  const universe = loadUniverse();
  const prisma = new PrismaClient();
  try {
    const records = await prisma.sieAssociateRecord.findMany({ where: { provider: "SIE" }, select: { externalCode: true, sourceType: true, personId: true, linkStatus: true } });
    const cards = await prisma.associateCard.findMany({ select: { id: true, personId: true, status: true } });
    const walletPasses = await prisma.cardWalletPass.findMany({ select: { cardId: true, syncStatus: true } });
    const quotasByPerson = await prisma.associateQuota.groupBy({ by: ["personId"], _count: { _all: true } });
    const paidQuotasByPerson = await prisma.associateQuota.groupBy({ by: ["personId"], where: { financialStatus: "PAGADA" }, _count: { _all: true } });
    const pendingQuotasByPerson = await prisma.associateQuota.groupBy({ by: ["personId"], where: { financialStatus: { in: ["PENDIENTE", "PARCIAL"] } }, _count: { _all: true } });

    const cardPersons = new Set(cards.map((c) => c.personId));
    const walletCardIds = new Set(walletPasses.filter((p) => p.syncStatus === "SYNCED").map((p) => p.cardId));
    const personsWithSyncedWallet = new Set(cards.filter((c) => walletCardIds.has(c.id)).map((c) => c.personId));

    const quotaCount = (personId: number | null) => personId == null ? 0 : (quotasByPerson.find((q) => q.personId === personId)?._count._all ?? 0);
    const paidCount = (personId: number | null) => personId == null ? 0 : (paidQuotasByPerson.find((q) => q.personId === personId)?._count._all ?? 0);
    const pendingCount = (personId: number | null) => personId == null ? 0 : (pendingQuotasByPerson.find((q) => q.personId === personId)?._count._all ?? 0);

    // Deriva de estado: sourceType local distinto del tipo de la API.
    const drifted = records.filter((r) => {
      const u = universe.get(r.externalCode);
      return u && u.tipo !== r.sourceType;
    });

    // Persona → códigos vigentes según la API.
    const vigenteCodesByPerson = new Map<number, string[]>();
    for (const r of records) {
      if (r.personId == null) continue;
      const u = universe.get(r.externalCode);
      if (u && u.vigente) {
        const list = vigenteCodesByPerson.get(r.personId) ?? [];
        list.push(r.externalCode);
        vigenteCodesByPerson.set(r.personId, list);
      }
    }

    const simulation = {
      totalDriftedCodes: drifted.length,
      byTransition: (() => {
        const m: Record<string, number> = {};
        for (const r of drifted) {
          const u = universe.get(r.externalCode)!;
          const k = `${r.sourceType}→${u.tipo}`;
          m[k] = (m[k] ?? 0) + 1;
        }
        return m;
      })(),
      personClassification: (() => {
        const persons = new Set(drifted.map((r) => r.personId).filter((id): id is number => id != null));
        let keepAnotherVigente = 0;
        let loseLastVigente = 0;
        let withCard = 0;
        let withSyncedWallet = 0;
        let withQuotas = 0;
        let withPaidQuotas = 0;
        let withPendingQuotas = 0;
        for (const pid of persons) {
          const otherVigente = (vigenteCodesByPerson.get(pid) ?? []).length;
          if (otherVigente > 0) keepAnotherVigente += 1; else loseLastVigente += 1;
          if (cardPersons.has(pid)) withCard += 1;
          if (personsWithSyncedWallet.has(pid)) withSyncedWallet += 1;
          if (quotaCount(pid) > 0) withQuotas += 1;
          if (paidCount(pid) > 0) withPaidQuotas += 1;
          if (pendingCount(pid) > 0) withPendingQuotas += 1;
        }
        return {
          distinctPersons: persons.size,
          keepAnotherVigente,
          loseLastVigente,
          withCard,
          withSyncedWallet,
          withQuotas,
          withPaidQuotas,
          withPendingQuotas,
        };
      })(),
    };

    const exceptions = {
      identityConflict08401: { code: "08401", classification: "IDENTITY_CONFLICT", strategy: "No fusionar; preservar el código; revisión manual de las personas locales duplicadas." },
      multiVigente: { codes: ["10168", "10254"], principal: "10254", strategy: "Preservar ambas vigencias de origen; seleccionar 10254 como principal; excepción institucional." },
      anomalous299: { identityDocType: "1", codesCount: 299, allAnulado: true, strategy: "Preservar los 299 códigos como históricos; no fusionar ni asignar identidades ambiguas; escalar al IIMP." },
      localOnly99990004: { code: "99990004", strategy: "Preservar; excluir de los indicadores oficiales; no candidato a eliminación." },
      noDomiciliado00706: { code: "00706", docType: "0", strategy: "Incorporar con el nuevo tipo documental NO_DOMICILIADO (INSERT_PERSON + INSERT_ASSOCIATE_CODE)." },
      nameDifferences: { heuristicCount: 1600, strategy: "Normalizar y comparar campo a campo; no sobrescribir datos válidos con null; actualización solo con autorización." },
      classificationNote: "Excepciones que bloquean una OPERACIÓN individual (08401, multi-vigente, 299, nombres) no impiden completar la migración integral: se aíslan como pendientes de revisión institucional sin bloquear el resto.",
    };

    writeFileSync(join(REPORT_DIR, "state-simulation.json"), JSON.stringify({ generatedAt: new Date().toISOString(), simulation }, null, 2), "utf8");
    writeFileSync(join(REPORT_DIR, "exceptions.json"), JSON.stringify({ generatedAt: new Date().toISOString(), exceptions }, null, 2), "utf8");

    console.log(JSON.stringify({ status: "ANALYSIS_OK", simulation, exceptions }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error(JSON.stringify({ status: "ANALYSIS_FAILED", message: e instanceof Error ? e.message : String(e) })); process.exit(1); });
