import { prisma } from "@/lib/prisma";
import { PaymentRepository } from "../Repositories/PaymentRepository";
import { PaymentConfirmationEmailService } from "./PaymentConfirmationEmailService";
import { FacturacionNotificationService } from "./FacturacionNotificationService";
import { ManualPaymentCoverageService, type CoverageServiceLine } from "./ManualPaymentCoverageService";

type TaskStatus = "DONE" | "PENDING" | "FAILED" | "SKIPPED";
const MAX_ATTEMPTS = 5;

function parseServices(raw: unknown): CoverageServiceLine[] {
  if (!Array.isArray(raw)) return [];
  return (raw as Array<Record<string, unknown>>)
    .map((item): CoverageServiceLine | null => {
      const concept = item.concepto === "INSCRIPCION" ? "INSCRIPCION" : item.concepto === "CUOTA" ? "CUOTA" : null;
      const anno = Number(item.anno);
      const monto = Number(item.monto);
      const moneda = typeof item.moneda === "string" ? item.moneda : null;
      if (!concept || !Number.isSafeInteger(anno) || !Number.isFinite(monto) || !moneda) return null;
      return { concept, anno, monto, moneda, fechaInicio: typeof item.fechaInicio === "string" ? item.fechaInicio : null, fechaFin: typeof item.fechaFin === "string" ? item.fechaFin : null };
    })
    .filter((line): line is CoverageServiceLine => line !== null);
}

/**
 * Tarea durable de efectos locales posteriores a la confirmación de PAGO_MANUAL.
 * Se crea/actualiza al confirmar el voucher y puede reintentarse por worker/reinicio
 * sin volver a enviar POST /asociados. Idempotente (cobertura/correo/carnet).
 */
export class ManualPostVoucherTaskService {
  constructor(
    private readonly coverage = new ManualPaymentCoverageService(),
    private readonly confirmation = new PaymentConfirmationEmailService(new PaymentRepository()),
    private readonly facturacion = new FacturacionNotificationService(),
  ) {}

  async enqueue(applicationId: number, integrationId: number | null): Promise<void> {
    await prisma.$executeRawUnsafe(
      `INSERT INTO "manual_post_voucher_tasks" ("application_id","integration_id","status","attempts","updated_at")
       VALUES ($1,$2,'PENDING',0, now())
       ON CONFLICT ("application_id") DO UPDATE SET "integration_id" = EXCLUDED."integration_id", "updated_at" = now()
       WHERE "manual_post_voucher_tasks"."status" <> 'DONE'`,
      applicationId,
      integrationId,
    );
  }

  async process(applicationId: number): Promise<TaskStatus> {
    const rows = await prisma.$queryRawUnsafe<Array<{ status: string; attempts: number }>>(
      `SELECT "status","attempts" FROM "manual_post_voucher_tasks" WHERE "application_id" = $1`,
      applicationId,
    );
    const task = rows[0];
    if (!task || task.status === "DONE") return "SKIPPED";

    const integration = await prisma.associateIntegration.findUnique({
      where: { applicationId },
      select: { id: true, status: true, operation: true, externalVoucher: true, externalCuotas: true },
    });
    if (!integration || integration.status !== "SYNCED" || integration.operation !== "PAGO_MANUAL" || integration.externalVoucher == null) {
      return "PENDING";
    }

    const application = await prisma.membershipApplication.findUnique({
      where: { id: applicationId },
      select: { personId: true, documentType: true, documentNumber: true, affiliateType: true },
    });
    const payment = await prisma.payment.findFirst({
      where: { applicationId, status: "PAID" },
      orderBy: { paymentDate: "desc" },
      select: { id: true, paymentDate: true },
    });

    try {
      if (application?.personId && payment) {
        const services = parseServices(integration.externalCuotas);
        if (services.length > 0) {
          await this.coverage.apply({
            personId: application.personId,
            documentType: application.documentType,
            documentNumber: application.documentNumber,
            paymentId: payment.id,
            voucher: integration.externalVoucher,
            membershipType: application.affiliateType === "STUDENT" ? "Estudiante" : "Activo",
            services,
            coveredAt: payment.paymentDate ?? new Date(),
          });
        }
        await this.confirmation.sendIfNeeded(payment.id);
        await this.facturacion.sendIfNeeded(payment.id);
      }
      await this.mark(applicationId, "DONE", task.attempts, null);
      return "DONE";
    } catch (error) {
      const attempts = task.attempts + 1;
      const status = attempts >= MAX_ATTEMPTS ? "FAILED" : "PENDING";
      await this.mark(applicationId, status, attempts, error instanceof Error ? error.message : "Error local");
      return status;
    }
  }

  async processPending(limit = 50): Promise<{ processed: number; done: number; pending: number }> {
    const rows = await prisma.$queryRawUnsafe<Array<{ application_id: number }>>(
      `SELECT "application_id" FROM "manual_post_voucher_tasks"
       WHERE "status" IN ('PENDING','FAILED') AND "attempts" < $1
       ORDER BY "updated_at" ASC LIMIT $2`,
      MAX_ATTEMPTS,
      Math.max(1, Math.min(limit, 500)),
    );
    let done = 0;
    let pending = 0;
    for (const row of rows) {
      const status = await this.process(row.application_id);
      if (status === "DONE") done += 1;
      else pending += 1;
    }
    return { processed: rows.length, done, pending };
  }

  private async mark(applicationId: number, status: string, attempts: number, lastError: string | null): Promise<void> {
    await prisma.$executeRawUnsafe(
      `UPDATE "manual_post_voucher_tasks" SET "status" = $2, "attempts" = $3, "last_error" = $4, "updated_at" = now() WHERE "application_id" = $1`,
      applicationId,
      status,
      attempts,
      lastError ? lastError.slice(0, 500) : null,
    );
  }
}
