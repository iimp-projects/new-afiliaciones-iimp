/**
 * QA LOCAL — evidencia de concurrencia y ciclo de vida contra PostgreSQL real.
 *
 * Valida sobre servicios de reserva reales (conexiones independientes):
 *  - Dos reservas concurrentes sobre la misma obligación: una sola gana.
 *  - Pasarela bloquea voucher y voucher bloquea pasarela.
 *  - CONFIRMED (PAID) no se reutiliza.
 *  - UNCERTAIN permanece bloqueado (release no lo libera).
 *  - Release seguro permite re-reservar.
 *  - Advisory lock por persona serializa ejecuciones.
 *
 * Datos sintéticos con limpieza; no toca obligaciones reales.
 *
 *   npx tsx scripts/qa-financial-reservation-concurrency.ts
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { PrismaFinancialReservationStore } from "../modules/afiliaciones/payments/Reservations/PrismaFinancialReservationStore";
import { FinancialObligationReservationService, ReservationUnavailableError } from "../modules/afiliaciones/payments/Reservations/FinancialObligationReservationService";
import { PrismaVoucherRequestStore } from "../modules/afiliaciones/vouchers/Repositories/PrismaVoucherRequestStore";
import { sha256 } from "../modules/afiliaciones/quotas/Services/QuotaIdentityResolver";

const documentType = "DNI";
const documentNumber = `QA${randomUUID().replace(/-/g, "").slice(0, 10)}`.toUpperCase();
const ownerPrefix = `QA-${randomUUID().slice(0, 8)}`;

const dbA = new PrismaClient();
const dbB = new PrismaClient();
const storeA = new PrismaFinancialReservationStore(dbA);
const storeB = new PrismaFinancialReservationStore(dbB);

function baseInput(ownerRef: string, kind: "GATEWAY_ORDER" | "MANUAL_VOUCHER", year: number) {
  return {
    documentType,
    documentNumber,
    personId: null,
    obligations: [{ concept: "CUOTA" as const, year, currency: "S/" }],
    kind,
    ownerType: kind === "GATEWAY_ORDER" ? ("PAYMENT" as const) : ("VOUCHER_REQUEST" as const),
    ownerRef,
  };
}

async function cleanup() {
  const hash = sha256(`${documentType.trim().toUpperCase()}|${documentNumber.trim().toUpperCase()}`);
  await dbA.financialObligationReservation.deleteMany({ where: { documentNumberHash: hash } });
}

async function main() {
  const checks: Record<string, unknown> = {};

  // 1) Dos reservas concurrentes (conexiones independientes): una sola gana.
  const [a, b] = await Promise.all([
    storeA.reserve(baseInput(`${ownerPrefix}-1`, "GATEWAY_ORDER", 2091)),
    storeB.reserve(baseInput(`${ownerPrefix}-2`, "GATEWAY_ORDER", 2091)),
  ]);
  checks.concurrentGateway = { exactlyOneWinner: [a, b].filter((r) => r.ok).length === 1 };
  await storeA.release("PAYMENT", `${ownerPrefix}-1`);
  await storeA.release("PAYMENT", `${ownerPrefix}-2`);

  // 2) Pasarela ↔ voucher (ambas direcciones).
  const gateway = await storeA.reserve(baseInput(`${ownerPrefix}-g`, "GATEWAY_ORDER", 2092));
  const voucherBlocked = await storeB.reserve(baseInput(`${ownerPrefix}-v`, "MANUAL_VOUCHER", 2092));
  await storeA.release("PAYMENT", `${ownerPrefix}-g`);
  const voucherAllowed = await storeB.reserve(baseInput(`${ownerPrefix}-v2`, "MANUAL_VOUCHER", 2092));
  await storeB.release("VOUCHER_REQUEST", `${ownerPrefix}-v2`);

  const voucher = await storeA.reserve(baseInput(`${ownerPrefix}-v3`, "MANUAL_VOUCHER", 2093));
  const gatewayBlocked = await storeB.reserve(baseInput(`${ownerPrefix}-g2`, "GATEWAY_ORDER", 2093));
  await storeA.release("VOUCHER_REQUEST", `${ownerPrefix}-v3`);
  checks.mutualExclusion = {
    gatewayBlocksVoucher: gateway.ok && !voucherBlocked.ok && voucherAllowed.ok,
    voucherBlocksGateway: voucher.ok && !gatewayBlocked.ok,
  };

  // 3) CONFIRMED (PAID pendiente de SIE) no se reutiliza.
  const paid = await storeA.reserve(baseInput(`${ownerPrefix}-p`, "GATEWAY_ORDER", 2094));
  await storeA.markConfirmed("PAYMENT", `${ownerPrefix}-p`);
  const paidReuse = await storeB.reserve(baseInput(`${ownerPrefix}-p2`, "GATEWAY_ORDER", 2094));
  checks.confirmedNotReusable = { confirmed: paid.ok, reuseBlocked: !paidReuse.ok };

  // 4) UNCERTAIN permanece bloqueado; release no lo libera.
  const uncertain = await storeA.reserve(baseInput(`${ownerPrefix}-u`, "GATEWAY_ORDER", 2095));
  await storeA.markUncertain("PAYMENT", `${ownerPrefix}-u`);
  await storeA.release("PAYMENT", `${ownerPrefix}-u`);
  const uncertainReuse = await storeB.reserve(baseInput(`${ownerPrefix}-u2`, "GATEWAY_ORDER", 2095));
  checks.uncertainStaysBlocked = { marked: uncertain.ok, reuseBlocked: !uncertainReuse.ok };

  // 5) Advisory lock por persona serializa ejecuciones.
  const voucherStore = new PrismaVoucherRequestStore(dbA);
  const fakePersonId = 2_000_000 + Math.floor(Math.random() * 100_000);
  let active = 0;
  let maxConcurrent = 0;
  const work = () => voucherStore.withPersonLock(fakePersonId, async () => {
    active += 1;
    maxConcurrent = Math.max(maxConcurrent, active);
    await new Promise((resolve) => setTimeout(resolve, 120));
    await voucherStore.listByPerson(fakePersonId);
    active -= 1;
  });
  await Promise.all([work(), work(), work()]);
  checks.personLockSerialized = { maxConcurrent, serialized: maxConcurrent === 1 };

  // 6) Fail-closed: si la reserva no puede verificarse (esquema/tabla ausente), bloquear.
  const baseUrl = process.env.DATABASE_URL;
  if (baseUrl) {
    const badUrl = new URL(baseUrl);
    badUrl.searchParams.set("schema", `qa_missing_${Date.now()}`);
    const badClient = new PrismaClient({ datasources: { db: { url: badUrl.toString() } } });
    const failClosedService = new FinancialObligationReservationService(new PrismaFinancialReservationStore(badClient), () => true);
    let failClosed = false;
    try {
      await failClosedService.reserve(baseInput(`${ownerPrefix}-fc`, "GATEWAY_ORDER", 2090));
    } catch (error) {
      failClosed = error instanceof ReservationUnavailableError;
    }
    await badClient.$disconnect();
    checks.failClosedOnInfra = { failClosed };
  }

  const statuses = await dbA.financialObligationReservation.groupBy({ by: ["status"], _count: { _all: true } });
  await cleanup();
  console.log(JSON.stringify({ documentNumber, checks, reservationRowsForTest: statuses }, null, 2));
}

main()
  .then(() => { void dbA.$disconnect(); void dbB.$disconnect(); process.exit(0); })
  .catch(async (error) => {
    console.error("[qa-reservation] Falló:", error instanceof Error ? error.message : error);
    await cleanup().catch(() => undefined);
    void dbA.$disconnect();
    void dbB.$disconnect();
    process.exit(1);
  });
