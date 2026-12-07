import "dotenv/config";
import { config } from "dotenv";
import assert from "node:assert/strict";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { SieFinancialQuota, SieFinancialQuotaState } from "@/modules/afiliaciones/associates-integration/Models/AssociateIntegration";
import { PrismaQuotaFinancialBackfillRepository } from "@/modules/afiliaciones/quotas/Repositories/PrismaQuotaFinancialBackfillRepository";
import { PrismaQuotaRepository } from "@/modules/afiliaciones/quotas/Repositories/PrismaQuotaRepository";
import { QuotaFinancialBackfillService } from "@/modules/afiliaciones/quotas/Services/QuotaFinancialBackfillService";
import { QuotaFinancialIngestionService } from "@/modules/afiliaciones/quotas/Services/QuotaFinancialIngestionService";
import { QuotaFinancialReconciliationService } from "@/modules/afiliaciones/quotas/Services/QuotaFinancialReconciliationService";
import { QuotaIdentityResolver } from "@/modules/afiliaciones/quotas/Services/QuotaIdentityResolver";

config({ path: ".env.local", override: true });

const CODE = "TST01";
const PERSON_ID = 5734;
const result: Record<string, unknown> = {};

function state(): SieFinancialQuotaState {
  const quota: SieFinancialQuota = {
    orgCod: "001",
    socCod: CODE,
    socPagIte: 900,
    tipoLineaOriginal: "C",
    numeroCuotaFuncional: 1,
    estadoAsociado: "A",
    codigoPersona: "P0000013548",
    importeOriginal: "10",
    importeAbonado: "0",
    saldoPendiente: "10",
    monedaOriginal: "S/.",
    monedaNormalizada: "PEN",
    estadoFinanciero: "PENDIENTE",
    anio: 2024,
    periodoInicio: "2024-01-01",
    periodoFin: "2024-12-31",
    periodoInicioOriginal: "2024-01-01",
    periodoFinOriginal: "2024-12-31",
    fechaEmision: null,
    fechaEmisionOriginal: "1753-01-01",
    estadoContable: "PENDIENTE",
    documentoTipo: null,
    documentoSerie: null,
    documentoNumero: null,
    documentoFecha: null,
    documentoFechaOriginal: "1753-01-01",
    fechaPago: null,
    fechaPagoOriginal: "1753-01-01",
    referenciasServiciosContables: [],
    estadoLegacy: null,
    saldoConsistente: true,
    periodoValido: true,
    importesConocidos: true,
    indicadoresCalidadFinanciera: [],
    clasificacionDatosDesconocidos: null,
  };
  return { status: true, orgCod: "001", socCod: CODE, estadoAsociado: "A", codigoPersona: "P0000013548", sistemaOrigen: "SIE", versionContrato: "v2", fechaConsulta: "2026-12-03T00:00:00Z", cuotas: [quota] };
}

async function main() {
  const person = await prisma.person.findUnique({ where: { id: PERSON_ID }, select: { documentType: true, documentNumber: true } });
  assert.ok(person, "No existe la persona de prueba.");
  const resolver = new QuotaIdentityResolver();
  const identity = resolver.resolve({ provider: "SIE", documentType: person.documentType, documentNumber: person.documentNumber, concept: "CUOTA", year: 2024, quotaNumber: 1 });
  const personIdentity = resolver.resolvePerson({ provider: "SIE", documentType: person.documentType, documentNumber: person.documentNumber });

  const created = await prisma.associateQuota.create({
    data: {
      personId: PERSON_ID,
      institutionalCode: CODE,
      provider: "SIE",
      documentType: person.documentType,
      documentNumberHash: personIdentity.documentNumberHash,
      sourceKey: identity.sourceKey,
      sourcePayloadHash: "synthetic-v1",
      concept: "CUOTA",
      quotaNumber: 1,
      year: 2024,
      currency: "S/",
      amount: new Prisma.Decimal("10.00"),
      accountingStatus: "PENDIENTE",
      membershipType: "ACTIVE",
      isPresentInLastSuccessfulSync: true,
    },
    select: { id: true },
  });

  const source = {
    getAssociateState: async () => ({ status: false as const, message: "no usado" }),
    getFinancialQuotaStateBySocCod: async () => state(),
  };
  const repository = new PrismaQuotaFinancialBackfillRepository();
  const ingestion = new QuotaFinancialIngestionService(new PrismaQuotaRepository());
  const sie = { queryFinancialBySocCod: async () => ({ kind: "STATE" as const, state: state(), attempts: 1, retries: 0 }) };
  const service = new QuotaFinancialBackfillService(repository, sie, ingestion, repository);
  const correlationPrefix = "QA-CONCURRENT-" + Date.now();

  const [first, second] = await Promise.allSettled([
    service.execute({ socCods: [CODE], limit: 1, actorUserId: 1, correlationId: correlationPrefix + "-A" }),
    service.execute({ socCods: [CODE], limit: 1, actorUserId: 1, correlationId: correlationPrefix + "-B" }),
  ]);
  result.concurrent = [
    first.status === "fulfilled" ? { status: first.value.status, enriched: first.value.quotasEnriched, matched: first.value.quotasMatched } : { rejected: String(first.reason) },
    second.status === "fulfilled" ? { status: second.value.status, enriched: second.value.quotasEnriched, matched: second.value.quotasMatched } : { rejected: String(second.reason) },
  ];
  assert.equal(first.status, "fulfilled");
  assert.equal(second.status, "fulfilled");
  const firstResult = first.status === "fulfilled" ? first.value : null;
  const secondResult = second.status === "fulfilled" ? second.value : null;
  assert.ok(firstResult && secondResult);
  assert.equal(firstResult.quotasEnriched + secondResult.quotasEnriched, 1);
  assert.equal(firstResult.quotasMatched + secondResult.quotasMatched, 1);
  const auditCount = await prisma.auditLog.count({ where: { entity: "AssociateQuota", entityId: CODE, action: "ASSOCIATE_QUOTA_FINANCIAL_ENRICHED" } });
  result.audits = auditCount;
  assert.equal(auditCount, 1);

  const rows = await prisma.associateQuota.findMany({
    where: { OR: [{ socCod: CODE }, { institutionalCode: CODE }] },
    select: { id: true, legacyKey: true, contractVersion: true, originalAmount: true, paidAmount: true, balanceAmount: true, financialStatus: true },
  });
  result.rows = { total: rows.length, v2: rows.filter((row) => row.contractVersion === "v2").length, legacyKeys: rows.map((row) => row.legacyKey) };
  assert.equal(rows.length, 1);
  assert.equal(rows[0].contractVersion, "v2");
  assert.equal(rows[0].legacyKey, "SIE|001|TST01|900");
  assert.equal(rows[0].originalAmount?.toFixed(4), "10.0000");
  assert.equal(rows[0].paidAmount?.toFixed(4), "0.0000");
  assert.equal(rows[0].balanceAmount?.toFixed(4), "10.0000");
  assert.equal(rows[0].financialStatus, "PENDIENTE");

  const reconciliation = new QuotaFinancialReconciliationService(repository, sie, ingestion);
  const report = await reconciliation.report({ socCods: [CODE], limit: 1 });
  result.reconciliation = { totals: report.totals, differences: report.codesWithDifferences };
  assert.equal(report.codesWithDifferences, 0);
  assert.equal(report.totals.MATCH, 1);

  const before = rows[0].originalAmount?.toFixed(4) ?? null;
  await prisma.$transaction(async (tx) => {
    await tx.associateQuota.update({ where: { id: created.id }, data: { originalAmount: new Prisma.Decimal("999.9999") } });
    throw new Error("rollback forzado");
  }).catch(() => undefined);
  const after = await prisma.associateQuota.findUnique({ where: { id: created.id }, select: { originalAmount: true } });
  result.rollback = { before, after: after?.originalAmount?.toFixed(4) ?? null };
  assert.equal(after?.originalAmount?.toFixed(4) ?? null, before);

  await prisma.quotaFinancialBackfillRun.deleteMany({ where: { correlationId: { startsWith: correlationPrefix } } });
  await prisma.auditLog.deleteMany({ where: { entity: "AssociateQuota", entityId: CODE, action: "ASSOCIATE_QUOTA_FINANCIAL_ENRICHED" } });
  await prisma.associateQuota.delete({ where: { id: created.id } });

  const counts = await prisma.$queryRaw<Array<{ quotas: number; tariffs: number; synthetic: number }>>`
    SELECT (SELECT COUNT(*)::int FROM associate_quotas) AS quotas,
           (SELECT COUNT(*)::int FROM quota_tariffs) AS tariffs,
           (SELECT COUNT(*)::int FROM associate_quotas WHERE institutional_code = 'TST01') AS synthetic
  `;
  result.counts = counts[0];
  assert.equal(counts[0].tariffs, 109);
  assert.equal(counts[0].synthetic, 0);

  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  console.error("[qa-financial-concurrency] Fallo.");
  if (error instanceof Error) console.error(error.message);
  process.exitCode = 1;
}).finally(async () => {
  await prisma.$disconnect();
});
