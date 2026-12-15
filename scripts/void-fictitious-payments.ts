import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PaymentGateway, PaymentMethod, PaymentStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ApplicationStatusCalculatorService } from "@/modules/afiliaciones/postulacion/Services/ApplicationStatusCalculatorService";

/**
 * Corrige pagos fantasma creados por la carga masiva del 2026-10-03:
 * PAID + BANK_TRANSFER + paymentMethod UNKNOWN + sin referencia + sin fecha
 * + sin gatewayPayload. Elimina el pago (con backup y auditoría) y recalcula
 * el estado del expediente desde las áreas. Dry-run por defecto.
 *
 * Uso:
 *   tsx scripts/void-fictitious-payments.ts --apply            # todo el lote
 *   tsx scripts/void-fictitious-payments.ts --dni=40120229 --apply
 *   tsx scripts/void-fictitious-payments.ts --backup-dir=<ruta> --apply
 */

const AUDIT_ACTION = "PAYMENT_VOIDED_FICTITIOUS_BATCH";
const NOTE = "Pago ficticio de carga masiva 2026-10-03 anulado por corrección operativa.";

type Args = { apply: boolean; dni?: string; backupDir: string };

function parseArgs(argv: string[]): Args {
  const dniArg = argv.find((arg) => arg.startsWith("--dni="));
  const backupArg = argv.find((arg) => arg.startsWith("--backup-dir="));
  return {
    apply: argv.includes("--apply"),
    dni: dniArg ? dniArg.slice("--dni=".length) : undefined,
    backupDir: backupArg ? backupArg.slice("--backup-dir=".length) : tmpdir(),
  };
}

function isPhantom(payment: {
  gateway: PaymentGateway;
  paymentMethod: PaymentMethod;
  transactionId: string | null;
  paymentDate: Date | null;
  gatewayPayload: Prisma.JsonValue | null;
}): boolean {
  return (
    payment.gateway === PaymentGateway.BANK_TRANSFER &&
    payment.paymentMethod === PaymentMethod.UNKNOWN &&
    payment.transactionId === null &&
    payment.paymentDate === null &&
    payment.gatewayPayload === null
  );
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const calculator = new ApplicationStatusCalculatorService();

  const candidates = await prisma.payment.findMany({
    where: {
      status: PaymentStatus.PAID,
      gateway: PaymentGateway.BANK_TRANSFER,
      paymentMethod: PaymentMethod.UNKNOWN,
      transactionId: null,
      paymentDate: null,
      ...(args.dni ? { application: { person: { documentNumber: args.dni } } } : {}),
    },
    select: {
      id: true,
      applicationId: true,
      gateway: true,
      status: true,
      totalAmount: true,
      transactionId: true,
      paymentDate: true,
      paymentMethod: true,
      paymentChannel: true,
      createdAt: true,
      gatewayPayload: true,
      billing: { select: { id: true, taxId: true, businessName: true, invoice: { select: { id: true } } } },
      application: { select: { id: true, status: true, affiliateType: true, documentType: true, documentNumber: true } },
    },
    orderBy: { id: "asc" },
  });

  const phantoms = candidates.filter((payment) => isPhantom(payment));

  if (phantoms.length === 0) {
    console.log(args.dni ? `DNI ${args.dni}: sin pagos fantasma.` : "Sin pagos fantasma pendientes.");
    return;
  }

  const coverageIds = new Set(
    (
      await prisma.manualPaymentCoverage.findMany({
        where: { paymentId: { in: phantoms.map((p) => p.id) } },
        select: { paymentId: true },
      })
    ).map((row) => row.paymentId),
  );

  const hasInvoice = (payment: (typeof phantoms)[number]) => Boolean(payment.billing?.invoice);
  const eligible = phantoms.filter((payment) => !hasInvoice(payment) && !coverageIds.has(payment.id));
  const skipped = phantoms.filter((payment) => hasInvoice(payment) || coverageIds.has(payment.id));

  const totalAmount = eligible.reduce((sum, payment) => sum + Number(payment.totalAmount), 0);
  const appIds = new Set(eligible.map((payment) => payment.applicationId));
  const studentCount = eligible.filter((payment) => payment.application?.affiliateType === "STUDENT").length;

  console.log(`Pagos fantasma detectados: ${phantoms.length}`);
  console.log(`  elegibles para anular: ${eligible.length} (expedientes: ${appIds.size}, monto total S/ ${totalAmount.toFixed(2)})`);
  console.log(`  de los cuales STUDENT (quedarán COMPLETED, no apto para pago): ${studentCount}`);
  if (skipped.length > 0) {
    console.log(`  omitidos (comprobante emitido / cobertura): ${skipped.length}`);
    for (const payment of skipped.slice(0, 10)) {
      console.log(`    - pago #${payment.id} app#${payment.applicationId} ${hasInvoice(payment) ? "comprobante" : "cobertura"}`);
    }
  }
  console.log("  muestra:");
  for (const payment of eligible.slice(0, 5)) {
    console.log(`    - pago #${payment.id} app#${payment.applicationId} DNI ${payment.application?.documentNumber} S/ ${payment.totalAmount}`);
  }

  if (!args.apply) {
    console.log("\n[dry-run] Sin cambios. Ejecute con --apply para anular y recalcular.");
    return;
  }

  const backupPath = join(args.backupDir, `void-phantoms-${args.dni ?? "batch"}-${Date.now()}.json`);
  writeFileSync(
    backupPath,
    JSON.stringify(
      {
        note: NOTE,
        generatedAt: new Date().toISOString(),
        total: eligible.length,
        payments: eligible.map((payment) => ({
          id: payment.id,
          applicationId: payment.applicationId,
          documentNumber: payment.application?.documentNumber ?? null,
          gateway: payment.gateway,
          status: payment.status,
          totalAmount: payment.totalAmount.toString(),
          transactionId: payment.transactionId,
          paymentDate: payment.paymentDate,
          paymentMethod: payment.paymentMethod,
          paymentChannel: payment.paymentChannel,
          createdAt: payment.createdAt.toISOString(),
          applicationStatusBefore: payment.application?.status ?? null,
          billing: payment.billing ? { id: payment.billing.id, taxId: payment.billing.taxId, businessName: payment.billing.businessName } : null,
        })),
      },
      null,
      2,
    ),
    "utf8",
  );
  console.log(`\nBackup: ${backupPath}`);

  const byApplication = new Map<number, typeof eligible>();
  for (const payment of eligible) {
    if (payment.applicationId == null) continue;
    const list = byApplication.get(payment.applicationId) ?? [];
    list.push(payment);
    byApplication.set(payment.applicationId, list);
  }

  const result: Record<string, number> = {};
  let processed = 0;

  for (const [applicationId, payments] of byApplication) {
    await prisma.$transaction(async (tx) => {
      for (const payment of payments) {
        await tx.auditLog.create({
          data: {
            action: AUDIT_ACTION,
            entity: "Payment",
            entityId: String(payment.id),
            oldValues: {
              applicationId: payment.applicationId,
              documentNumber: payment.application?.documentNumber ?? null,
              gateway: payment.gateway,
              status: payment.status,
              totalAmount: payment.totalAmount.toString(),
              transactionId: payment.transactionId,
              paymentDate: payment.paymentDate,
              paymentMethod: payment.paymentMethod,
              createdAt: payment.createdAt.toISOString(),
            } as Prisma.InputJsonValue,
            newValues: { deleted: true, applicationId, note: NOTE } as Prisma.InputJsonValue,
          },
        });
        if (payment.billing) await tx.billing.delete({ where: { id: payment.billing.id } });
        await tx.payment.delete({ where: { id: payment.id } });
      }
      const status = await calculator.recalculate(applicationId, tx);
      result[status] = (result[status] ?? 0) + 1;
    });

    processed++;
    if (processed % 100 === 0) console.log(`  procesados ${processed}/${byApplication.size} expedientes...`);
  }

  console.log(`\n[aplicado] expedientes corregidos: ${byApplication.size}`);
  for (const [status, count] of Object.entries(result).sort()) {
    console.log(`  ${status}: ${count}`);
  }
  if (skipped.length > 0) console.log(`  omitidos: ${skipped.length}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
