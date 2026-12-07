import "dotenv/config";
import { config } from "dotenv";
import assert from "node:assert/strict";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { LegacyTariffRow } from "@/modules/afiliaciones/quotas/tariffs/Models/QuotaTariff";
import { PrismaQuotaTariffRepository } from "@/modules/afiliaciones/quotas/tariffs/Repositories/PrismaQuotaTariffRepository";
import { QuotaTariffManagementService } from "@/modules/afiliaciones/quotas/tariffs/Services/QuotaTariffManagementService";
import { QuotaTariffImportService } from "@/modules/afiliaciones/quotas/tariffs/Services/QuotaTariffImportService";
import { QuotaTariffReconciliationService } from "@/modules/afiliaciones/quotas/tariffs/Services/QuotaTariffReconciliationService";
import { SieSqlServerTariffSource } from "@/modules/afiliaciones/quotas/tariffs/Services/SieSqlServerTariffSource";

config({ path: ".env.local" });

const TEST_YEARS = [2096, 2097, 2098, 2099];
const CORRELATION_PREFIX = `IT-TARIFFS-${Date.now()}`;
const result: Record<string, unknown> = {};

async function cleanup() {
  const tariffs = await prisma.quotaTariff.findMany({ where: { year: { in: TEST_YEARS } }, select: { id: true } });
  const ids = tariffs.map((row) => row.id);
  if (ids.length > 0) {
    await prisma.quotaTariffRevision.deleteMany({ where: { tariffId: { in: ids } } });
    await prisma.quotaTariff.deleteMany({ where: { id: { in: ids } } });
  }
  await prisma.quotaTariffImportRun.deleteMany({ where: { correlationId: { startsWith: "IT-TARIFFS-" } } });
  await prisma.auditLog.deleteMany({ where: { traceId: { startsWith: "IT-TARIFFS-" } } });
}

async function actorId(): Promise<number> {
  const user = await prisma.user.findFirst({ where: { status: "ACTIVE" }, select: { id: true }, orderBy: { id: "asc" } });
  assert.ok(user, "La cuenta QA local no existe.");
  return user.id;
}

function reasonOf(item: PromiseSettledResult<unknown>): string {
  if (item.status === "fulfilled") return "ok";
  if (item.reason instanceof Error) return item.reason.message;
  return String(item.reason);
}

async function main() {
  await cleanup();
  const actor = await actorId();
  const repository = new PrismaQuotaTariffRepository();
  const management = new QuotaTariffManagementService(repository, { now: () => new Date("2026-12-03T12:00:00Z") });
  const meta = (name: string) => ({ correlationId: `${CORRELATION_PREFIX}-${name}`, endpoint: "integration", httpMethod: "TEST" });
  const input = (year: number, activo: string, colaborador: string | null, estudiante: string) => ({ year, activo, colaborador, estudiante, currency: "PEN" as const, reason: "Prueba de integracion local" });

  // 1. Creacion simultanea: solo una debe ganar.
  const creation = await Promise.allSettled([
    management.createYearConfig({ id: actor }, input(2098, "150", "75", "0"), meta("create-a")),
    management.createYearConfig({ id: actor }, input(2098, "150", "75", "0"), meta("create-b")),
  ]);
  const creationReasons = creation.map(reasonOf);
  const creationFulfilled = creation.filter((item) => item.status === "fulfilled").length;
  const creationRejected = creation.filter((item) => item.status === "rejected").length;
  if (creationFulfilled !== 1) console.log(JSON.stringify({ creationReasons }, null, 2));
  assert.equal(creationFulfilled, 1, "La creacion simultanea debe tener exactamente un ganador.");
  assert.equal(creationRejected, 1, "La creacion simultanea debe rechazar exactamente un intento.");
  const createdRows = await prisma.quotaTariff.findMany({ where: { year: 2098 }, orderBy: { variant: "asc" } });
  assert.equal(createdRows.length, 3, "La creacion simultanea no debe duplicar filas.");
  result.simultaneousCreation = { fulfilled: creationFulfilled, rejected: creationRejected, rows: createdRows.length, reasons: creationReasons };

  // 2. Modificacion concurrente con la misma version esperada.
  const original = await prisma.quotaTariff.findMany({ where: { year: 2098 } });
  const expectedUpdatedAt = original.reduce((latest, row) => (row.updatedAt > latest ? row.updatedAt : latest), original[0].updatedAt).toISOString();
  const updates = await Promise.allSettled([
    management.updateYearConfig({ id: actor }, { ...input(2098, "160", "80", "0"), expectedUpdatedAt }, meta("update-a")),
    management.updateYearConfig({ id: actor }, { ...input(2098, "170", "80", "0"), expectedUpdatedAt }, meta("update-b")),
  ]);
  const updateReasons = updates.map(reasonOf);
  const updateFulfilled = updates.filter((item) => item.status === "fulfilled").length;
  const updateRejected = updates.filter((item) => item.status === "rejected").length;
  if (updateFulfilled !== 1) console.log(JSON.stringify({ updateReasons }, null, 2));
  assert.equal(updateFulfilled, 1, "La modificacion concurrente debe tener exactamente un ganador.");
  assert.equal(updateRejected, 1, "La modificacion concurrente debe detectar exactamente un conflicto.");
  const finalActivo = await prisma.quotaTariff.findFirst({ where: { year: 2098, membershipCategory: "ACTIVO", variant: "STANDARD" } });
  assert.ok(finalActivo && ["160.0000", "170.0000"].includes(finalActivo.amount.toFixed(4)), "El importe final debe ser uno de los dos intentos.");
  result.concurrentUpdate = { fulfilled: updateFulfilled, rejected: updateRejected, finalActivo: finalActivo.amount.toFixed(4), reasons: updateReasons };

  // 3. Importaciones simultaneas con la fuente real + una fila sintetica 2099.
  const realSource = new SieSqlServerTariffSource();
  const syntheticRow: LegacyTariffRow = {
    year: 2099,
    amountActivo: "200.0000",
    currencyActivo: "S/.",
    amountColaborador: "100.0000",
    currencyColaborador: "S/.",
    amountEstudiante: "50.0000",
    currencyEstudiante: "S/.",
    amountEg: "0.0000",
    currencyEg: "S/.",
  };
  const source = {
    fetchLegacyTariffs: async () => [...(await realSource.fetchLegacyTariffs()), syntheticRow],
  };
  const importer = new QuotaTariffImportService(repository, source);
  const imports = await Promise.allSettled([
    importer.execute({ id: actor }, meta("import-a")),
    importer.execute({ id: actor }, meta("import-b")),
  ]);
  const importReasons = imports.map(reasonOf);
  const importFulfilled = imports.filter((item) => item.status === "fulfilled").length;
  const importRejected = imports.filter((item) => item.status === "rejected").length;
  if (importFulfilled !== 1) console.log(JSON.stringify({ importReasons }, null, 2));
  assert.equal(importFulfilled, 1, "La importacion simultanea debe tener exactamente un exito.");
  assert.equal(importRejected, 1, "La importacion simultanea debe rechazar el duplicado.");
  const imported2099 = await prisma.quotaTariff.count({ where: { year: 2099 } });
  assert.equal(imported2099, 4, "La importacion simultanea no debe duplicar la tarifa sintetica.");
  const failedRuns = await prisma.quotaTariffImportRun.count({ where: { correlationId: { startsWith: `${CORRELATION_PREFIX}-import-` }, status: "FAILED" } });
  assert.equal(failedRuns, 1, "La corrida perdedora debe quedar registrada como FAILED.");
  result.simultaneousImports = { fulfilled: importFulfilled, rejected: importRejected, rows2099: imported2099, failedRuns, reasons: importReasons };

  // 4. Rollback transaccional real.
  await prisma.$transaction(async (tx) => {
    await tx.quotaTariff.create({
      data: {
        year: 2097,
        membershipCategory: "ACTIVO",
        variant: "STANDARD",
        amount: new Prisma.Decimal("150.0000"),
        currency: "PEN",
        status: "ACTIVE",
        source: "MANUAL",
        createdByUserId: actor,
        updatedByUserId: actor,
      },
    });
    throw new Error("rollback forzado");
  }).catch(() => undefined);
  const rollbackCount = await prisma.quotaTariff.count({ where: { year: 2097 } });
  assert.equal(rollbackCount, 0, "La transaccion revertida no debe persistir la tarifa.");
  result.rollback = { rowsAfterRollback: rollbackCount };

  // 5. Integridad del historial y Restrict.
  const historyConfig = await management.createYearConfig({ id: actor }, input(2096, "150", null, "0"), meta("history-create"));
  const historyRows = await prisma.quotaTariff.findMany({ where: { year: 2096 } });
  const activo = historyRows.find((row) => row.membershipCategory === "ACTIVO" && row.variant === "STANDARD");
  assert.ok(activo, "Debe existir la tarifa Activo de prueba.");
  await management.updateYearConfig({ id: actor }, { ...input(2096, "210", null, "0"), expectedUpdatedAt: historyConfig.updatedAt ?? undefined }, meta("history-update"));
  const revisions = await prisma.quotaTariffRevision.count({ where: { tariffId: activo.id } });
  assert.equal(revisions, 2, "Debe existir revision de creacion y de actualizacion.");
  let deleteBlocked = false;
  try {
    await prisma.quotaTariff.delete({ where: { id: activo.id } });
  } catch (error) {
    deleteBlocked = error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003";
  }
  assert.equal(deleteBlocked, true, "El historial debe impedir el borrado fisico (Restrict).");
  result.historyIntegrity = { revisions, deleteBlocked };

  // Limpieza y conciliacion final.
  await cleanup();
  const reconciliation = new QuotaTariffReconciliationService(repository, realSource);
  const report = await reconciliation.report();
  assert.equal(report.unexplained, 0, "La conciliacion final no debe tener diferencias sin explicar.");
  assert.equal(report.matched, 109, "La conciliacion final debe coincidir con las 109 tarifas historicas.");
  const remainingSynthetic = await prisma.quotaTariff.count({ where: { year: { in: TEST_YEARS } } });
  assert.equal(remainingSynthetic, 0, "No deben quedar tarifas sinteticas.");
  result.reconciliationAfterCleanup = { matched: report.matched, explained: report.explained, unexplained: report.unexplained, differences: report.differences.length };
  result.cleanup = { remainingSynthetic };

  console.log(JSON.stringify(result, null, 2));
}

main()
  .catch(async (error) => {
    console.error("[quota-tariffs-integration] Fallo la prueba de integracion.");
    if (error instanceof Error) console.error(error.message);
    process.exitCode = 1;
    await cleanup().catch(() => undefined);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
