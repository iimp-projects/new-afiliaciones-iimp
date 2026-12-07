import { prisma } from "@/lib/prisma";
import { PaymentRepository } from "../Repositories/PaymentRepository";
import { PaymentConfirmationEmailService } from "./PaymentConfirmationEmailService";
import { FacturacionNotificationService } from "./FacturacionNotificationService";
import { ManualPaymentCoverageService, type CoverageServiceLine } from "./ManualPaymentCoverageService";
import { isInternalCodeGenerationEnabled } from "@/modules/afiliaciones/asociados/Services/InstitutionalAssociateCodeService";
import { AssociatesApiClient } from "@/modules/afiliaciones/associates-integration/Clients/AssociatesApiClient";
import { getAssociatesApiConfig } from "@/modules/afiliaciones/associates-integration/Config/AssociatesApiConfig";
import { PrismaQuotaRepository } from "@/modules/afiliaciones/quotas/Repositories/PrismaQuotaRepository";
import { PrismaQuotaSyncItemRepository } from "@/modules/afiliaciones/quotas/Repositories/PrismaQuotaSyncItemRepository";
import { PrismaQuotaSyncRepository } from "@/modules/afiliaciones/quotas/Repositories/PrismaQuotaSyncRepository";
import { PrismaQuotaUniverseRepository } from "@/modules/afiliaciones/quotas/Repositories/PrismaQuotaUniverseRepository";
import { QuotaIngestionService } from "@/modules/afiliaciones/quotas/Services/QuotaIngestionService";
import { QuotaSieClient } from "@/modules/afiliaciones/quotas/Services/QuotaSieClient";
import { QuotaSyncService } from "@/modules/afiliaciones/quotas/Services/QuotaSyncService";
import { QuotaUniverseService } from "@/modules/afiliaciones/quotas/Services/QuotaUniverseService";
import { PostgresQuotaSyncLock } from "@/modules/afiliaciones/quotas/Services/PostgresQuotaSyncLock";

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
      select: { id: true, status: true, operation: true, externalVoucher: true, externalCuotas: true, externalAssociateCode: true },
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
        // 1) Identidad institucional local.
        await this.linkInstitutionalIdentity(applicationId, integration.externalAssociateCode);
        // 2) Sincronización individual real de cuotas (GET /estado) con sourceKey propio.
        await this.syncQuotasFromSie(application.personId).catch(() => undefined);
        const services = parseServices(integration.externalCuotas);
        // Eventual consistency: si el SIE aún no refleja las cuotas cubiertas,
        // mantener la tarea PENDING (no marcar DONE prematuramente).
        if (!(await this.obligationsPersisted(application.personId, services))) {
          return "PENDING";
        }
        // 3) Cobertura financiera + vigencia/categoría/carnet.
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

  /** Sincroniza las cuotas del asociado con GET /asociados/estado reutilizando QuotaSyncService. */
  private async syncQuotasFromSie(personId: number): Promise<void> {
    const api = new AssociatesApiClient(getAssociatesApiConfig());
    const quotaRepository = new PrismaQuotaRepository(prisma);
    const itemRepository = new PrismaQuotaSyncItemRepository(prisma);
    const universe = new QuotaUniverseService(new PrismaQuotaUniverseRepository(prisma));
    const sie = new QuotaSieClient(api, { maxAttempts: 2 });
    const ingestion = new QuotaIngestionService(quotaRepository, itemRepository);
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) throw new Error("DATABASE_URL no configurada.");
    const lock = new PostgresQuotaSyncLock(databaseUrl);
    const service = new QuotaSyncService(universe, sie, ingestion, quotaRepository, new PrismaQuotaSyncRepository(prisma), itemRepository, lock);
    await service.run({ mode: "PERSON", personIds: [personId], dryRun: false });
  }

  /** Verifica que las cuotas cubiertas ya estén reflejadas localmente (consistencia eventual). */
  private async obligationsPersisted(personId: number, services: CoverageServiceLine[]): Promise<boolean> {
    const cuotas = services.filter((line) => line.concept === "CUOTA");
    if (cuotas.length === 0) return true;
    for (const line of cuotas) {
      const found = await prisma.associateQuota.findFirst({
        where: { personId, concept: "CUOTA", year: line.anno, accountingStatus: { in: ["EN_VOUCHER", "FACTURADO"] } },
        select: { id: true },
      });
      if (!found) return false;
    }
    return true;
  }

  /**
   * Vincula la identidad local al código devuelto por el SIE solo cuando Afiliaciones
   * NO es el generador (interno OFF) y no existe colisión. No sobrescribe códigos
   * existentes ni toca correlativos.
   */
  private async linkInstitutionalIdentity(applicationId: number, externalCode: number | null): Promise<void> {
    if (externalCode == null || isInternalCodeGenerationEnabled()) return;
    const app = await prisma.membershipApplication.findUnique({ where: { id: applicationId }, select: { personId: true, documentType: true, documentNumber: true } });
    if (!app?.personId) return;
    const person = await prisma.person.findUnique({ where: { id: app.personId }, select: { associateCode: true } });
    if (!person || person.associateCode) return;
    const code = String(externalCode);
    const collision = await prisma.person.findFirst({ where: { associateCode: code, id: { not: app.personId } }, select: { id: true } });
    if (collision) return;
    await prisma.person.update({ where: { id: app.personId }, data: { associateCode: code } });
    const existing = await prisma.sieAssociateRecord.findFirst({ where: { externalCode: code }, select: { id: true } });
    if (existing) {
      await prisma.sieAssociateRecord.update({ where: { id: existing.id }, data: { personId: app.personId, linkStatus: "LINKED", lastSyncedAt: new Date() } }).catch(() => undefined);
    } else {
      await prisma.sieAssociateRecord.create({ data: { provider: "SIE", externalCode: code, sourceType: "A", sourceDocumentType: app.documentType, documentNumber: app.documentNumber, personId: app.personId, linkStatus: "LINKED", origin: "SIE_MIGRATED" } }).catch(() => undefined);
    }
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
