import "dotenv/config";
import { config } from "dotenv";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { AssociatesApiClient } from "@/modules/afiliaciones/associates-integration/Clients/AssociatesApiClient";
import { PrismaQuotaFinancialBackfillRepository } from "@/modules/afiliaciones/quotas/Repositories/PrismaQuotaFinancialBackfillRepository";
import { PrismaQuotaRepository } from "@/modules/afiliaciones/quotas/Repositories/PrismaQuotaRepository";
import { QuotaFinancialBackfillService } from "@/modules/afiliaciones/quotas/Services/QuotaFinancialBackfillService";
import { QuotaFinancialIngestionService } from "@/modules/afiliaciones/quotas/Services/QuotaFinancialIngestionService";
import { QuotaSieClient } from "@/modules/afiliaciones/quotas/Services/QuotaSieClient";

config({ path: ".env.local", override: true });

type ManifestRow = {
  id: number | null;
  personId: number | null;
  currentSocCod: string | null;
  proposedSocCod: string | null;
  orgCod: string | null;
  socPagIte: number | null;
  sourceKey: string | null;
  proposedLegacyKey: string | null;
  evidence: Record<string, unknown>;
  preRepairHash: string | null;
  action: "RELABEL" | "IMPORT" | "NONE";
  risk: string;
  pilot?: "RELABEL" | "IMPORT";
};
type PilotManifest = { summary: Record<string, unknown>; rows: ManifestRow[] };

const OUT = "reports/sie-quotas-identity-repair-01";
const pilot = JSON.parse(readFileSync(`${OUT}/pilot-manifest.json`, "utf8")) as PilotManifest;
const relabelRows = pilot.rows.filter((row) => row.pilot === "RELABEL");
const importRows = pilot.rows.filter((row) => row.pilot === "IMPORT");
const correlationId = `IDENTITY-REPAIR-02-${Date.now()}`;
const runNumber = existsSync(`${OUT}/pilot-result.json`) ? 2 : 1;

function date(value: Date | null): string | null { return value ? value.toISOString().slice(0, 10) : null; }
function hashFields(row: { id: number; personId: number | null; institutionalCode: string | null; sourceKey: string; amount: string; currency: string; accountingStatus: string; periodStart: string | null; periodEnd: string | null; paidAt: string | null; receiptSerie: string | null; receiptNumber: string | null; legacyKey: string | null; contractVersion: string | null }): string {
  return createHash("sha256").update(JSON.stringify(row), "utf8").digest("hex");
}
function hashPrisma(row: Awaited<ReturnType<typeof prisma.associateQuota.findUnique>> & {}): string {
  return hashFields({
    id: row.id, personId: row.personId, institutionalCode: row.institutionalCode, sourceKey: row.sourceKey,
    amount: row.amount.toFixed(2), currency: row.currency, accountingStatus: row.accountingStatus,
    periodStart: date(row.periodStart), periodEnd: date(row.periodEnd), paidAt: date(row.paidAt),
    receiptSerie: row.receiptSerie, receiptNumber: row.receiptNumber, legacyKey: row.legacyKey, contractVersion: row.contractVersion,
  });
}
function serialize(row: NonNullable<Awaited<ReturnType<typeof prisma.associateQuota.findUnique>>>) {
  return {
    id: row.id, personId: row.personId, institutionalCode: row.institutionalCode, orgCode: row.orgCode,
    socCod: row.socCod, socPagIte: row.socPagIte, sourceKey: row.sourceKey,
    amount: row.amount.toFixed(4), currency: row.currency, accountingStatus: row.accountingStatus,
    periodStart: date(row.periodStart), periodEnd: date(row.periodEnd), paidAt: date(row.paidAt),
    receiptSerie: row.receiptSerie, receiptNumber: row.receiptNumber, legacyKey: row.legacyKey,
    contractVersion: row.contractVersion, financialStatus: row.financialStatus,
    originalAmount: row.originalAmount?.toFixed(4) ?? null, paidAmount: row.paidAmount?.toFixed(4) ?? null,
    balanceAmount: row.balanceAmount?.toFixed(4) ?? null, financialDataQuality: row.financialDataQuality,
  };
}

async function verifyIdentity() {
  const codes = [...new Set([...relabelRows, ...importRows].map((row) => row.proposedSocCod).filter((code): code is string => Boolean(code)))];
  const client = new AssociatesApiClient();
  const available = new Set<string>();
  for (const code of codes) {
    const state = await client.getFinancialQuotaStateBySocCod(code);
    if (state.status !== true || state.socCod !== code) throw new Error(`SIE no confirmó el código ${code}.`);
    for (const quota of state.cuotas) available.add(`${code}|${quota.socPagIte}`);
  }
  for (const row of [...relabelRows, ...importRows]) {
    if (row.proposedSocCod == null || row.socPagIte == null) throw new Error("Manifiesto incompleto.");
    if (!available.has(`${row.proposedSocCod}|${row.socPagIte}`)) throw new Error(`SIE no contiene ${row.proposedSocCod}|${row.socPagIte}.`);
  }
  return { codes, rows: available.size };
}

async function backup() {
  const ids = relabelRows.map((row) => row.id).filter((id): id is number => id != null);
  const rows = await prisma.associateQuota.findMany({ where: { id: { in: ids } } });
  if (!existsSync(`${OUT}/pilot-original-rows.json`)) {
    writeFileSync(`${OUT}/pilot-original-rows.json`, JSON.stringify(rows.map(serialize), null, 2));
  }
  writeFileSync(`${OUT}/pilot-import-plan.json`, JSON.stringify(importRows, null, 2));
  return rows;
}

async function relabel() {
  const relabeled: number[] = [];
  const unchanged: number[] = [];
  await prisma.$transaction(async (tx) => {
    for (const row of relabelRows) {
      if (row.id == null || !row.proposedSocCod || !row.proposedLegacyKey || !row.orgCod || row.socPagIte == null) throw new Error("Fila de reetiquetado incompleta.");
      const existing = await tx.associateQuota.findUnique({ where: { id: row.id } });
      if (!existing) throw new Error(`Cuota ${row.id} inexistente.`);
      if (existing.institutionalCode === row.proposedSocCod && existing.socCod === row.proposedSocCod && existing.legacyKey === row.proposedLegacyKey) {
        unchanged.push(row.id);
        continue;
      }
      if (hashPrisma(existing) !== row.preRepairHash) throw new Error(`HASH_MISMATCH:${row.id}`);
      const previousQuality = existing.financialDataQuality && typeof existing.financialDataQuality === "object" && !Array.isArray(existing.financialDataQuality)
        ? existing.financialDataQuality as Record<string, unknown>
        : {};
      const quality = { ...previousQuality, identityVerified: true, identityRepair: "IDENTITY-REPAIR-02", financialEnrichmentPending: existing.financialStatus == null };
      await tx.associateQuota.update({
        where: { id: row.id },
        data: {
          institutionalCode: row.proposedSocCod,
          orgCode: row.orgCod,
          socCod: row.proposedSocCod,
          socPagIte: row.socPagIte,
          legacyKey: row.proposedLegacyKey,
          contractVersion: "v2",
          financialDataQuality: quality as Prisma.InputJsonValue,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: null,
          action: "ASSOCIATE_QUOTA_IDENTITY_RELABEL",
          entity: "AssociateQuota",
          entityId: String(row.id),
          oldValues: { institutionalCode: existing.institutionalCode, legacyKey: existing.legacyKey, socPagIte: existing.socPagIte },
          newValues: { institutionalCode: row.proposedSocCod, legacyKey: row.proposedLegacyKey, socPagIte: row.socPagIte, correlationId },
          traceId: correlationId,
        },
      });
      relabeled.push(row.id);
    }
  }, { timeout: 60000 });
  return { relabeled, unchanged };
}

async function importHistorical() {
  const repository = new PrismaQuotaFinancialBackfillRepository();
  const service = new QuotaFinancialBackfillService(
    repository,
    new QuotaSieClient(new AssociatesApiClient()),
    new QuotaFinancialIngestionService(new PrismaQuotaRepository()),
    repository,
  );
  const execution = await service.execute({ socCods: ["00034"], limit: 1, allowHistoricalInsert: true, actorUserId: null, correlationId });
  const rows = await prisma.associateQuota.findMany({ where: { socCod: "00034", legacyKey: { not: null } }, select: { id: true, legacyKey: true, sourceKey: true, personId: true, originalAmount: true } });
  const imported = rows.map((row) => ({ id: row.id, legacyKey: row.legacyKey, sourceKey: row.sourceKey, personId: row.personId, originalAmount: row.originalAmount?.toFixed(4) ?? null }));
  writeFileSync(`${OUT}/pilot-imported-rows.json`, JSON.stringify(imported, null, 2));
  return execution;
}

async function verify(originals: Awaited<ReturnType<typeof backup>>) {
  const ids = relabelRows.map((row) => row.id).filter((id): id is number => id != null);
  const current = await prisma.associateQuota.findMany({ where: { id: { in: ids } } });
  const originalById = new Map(originals.map((row) => [row.id, row]));
  for (const row of current) {
    const original = originalById.get(row.id);
    const manifest = relabelRows.find((item) => item.id === row.id);
    assert.ok(original && manifest);
    assert.equal(row.institutionalCode, manifest.proposedSocCod);
    assert.equal(row.socCod, manifest.proposedSocCod);
    assert.equal(row.legacyKey, manifest.proposedLegacyKey);
    assert.equal(row.personId, original.personId);
    assert.equal(row.sourceKey, original.sourceKey);
    assert.equal(row.amount.toFixed(4), original.amount.toFixed(4));
    assert.equal(row.currency, original.currency);
    assert.equal(row.accountingStatus, original.accountingStatus);
  }
  const legacyKeys = relabelRows.map((row) => row.proposedLegacyKey).filter((key): key is string => Boolean(key));
  const imported = await prisma.associateQuota.findMany({ where: { socCod: "00034", legacyKey: { not: null } }, select: { id: true, legacyKey: true, personId: true, originalAmount: true } });
  const importedKeys = [...new Set(imported.map((row) => row.legacyKey).filter((key): key is string => Boolean(key)))];
  const totalPilotLegacy = await prisma.associateQuota.count({ where: { legacyKey: { in: [...legacyKeys, ...importedKeys] } } });
  assert.equal(totalPilotLegacy, legacyKeys.length + importedKeys.length);
  assert.equal(importedKeys.length, 32);
  assert.ok(imported.every((row) => row.personId === 5673));
  const tariffs = await prisma.$queryRaw<Array<{ count: number }>>`SELECT COUNT(*)::int AS count FROM quota_tariffs`;
  assert.equal(tariffs[0].count, 109);
  return {
    relabeled: current.length,
    imported: importedKeys.length,
    legacyKeys: totalPilotLegacy,
    code04116: await prisma.associateQuota.count({ where: { socCod: "04116" } }),
    code00034: await prisma.associateQuota.count({ where: { socCod: "00034" } }),
    tariffs: tariffs[0].count,
    totalQuotas: await prisma.associateQuota.count(),
    v2: await prisma.associateQuota.count({ where: { contractVersion: "v2" } }),
  };
}

function rollback(originals: Awaited<ReturnType<typeof backup>>, imported: Array<{ id: number; legacyKey: string | null }>) {
  const content = [
    "# Rollback piloto IDENTITY-REPAIR-02",
    "",
    "No ejecutar automáticamente. Usar solo con autorización.",
    "",
    "## Reetiquetados (restaurar valores originales)",
    "Restaurar `institutional_code`, `org_code`, `soc_cod`, `soc_pag_ite`, `legacy_key`, `contract_version` y `financial_data_quality` desde `pilot-original-rows.json`, preservando `person_id`, `source_key`, importes y períodos.",
    "",
    "## Importados (eliminar solo filas creadas por el piloto)",
    `Eliminar las ${imported.length} filas con los IDs de \`pilot-imported-rows.json\` (código 00034) y sus revisiones/auditoría del piloto. No tocar las filas 04116 reetiquetadas ni datos SIE.`,
    "",
    "## Verificación",
    "- 109 tarifas intactas.",
    "- No eliminar pagos, documentos ni obligaciones.",
    "- Repetir conciliación tras el rollback.",
  ].join("\n");
  writeFileSync(`${OUT}/pilot-rollback.md`, content);
}

async function main() {
  const identity = await verifyIdentity();
  const originals = await backup();
  const relabelResult = await relabel();
  const importResult = await importHistorical();
  const integrity = await verify(originals);
  const importedRows = JSON.parse(readFileSync(`${OUT}/pilot-imported-rows.json`, "utf8")) as Array<{ id: number; legacyKey: string | null }>;
  rollback(originals, importedRows);
  const result = { runNumber, correlationId, identity, relabeled: relabelResult.relabeled.length, relabelUnchanged: relabelResult.unchanged.length, imported: importResult.quotasInserted, importMatched: importResult.quotasMatched, importStatus: importResult.status, integrity };
  writeFileSync(`${OUT}/${runNumber === 1 ? "pilot-result.json" : "pilot-second-run.json"}`, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  console.error("[qa-identity-repair-pilot] Fallo.");
  if (error instanceof Error) console.error(error.message);
  process.exitCode = 1;
}).finally(async () => {
  await prisma.$disconnect();
});
