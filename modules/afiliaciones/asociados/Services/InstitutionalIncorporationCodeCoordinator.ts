import { PrismaClient, ValidationStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  InstitutionalAssociateCodeService,
  InstitutionalCodeGenerationError,
  isInstitutionalCodeGenerationEnabled,
  institutionalAssociateCodeService,
  type InstitutionalIncorporationType,
} from "./InstitutionalAssociateCodeService";
import { REINCORPORABLE_SIE_CATEGORY_CODES } from "./ReincorporationPolicy";

export type InstitutionalCodeCoordinatorStatus =
  | "DISABLED"
  | "GENERATED"
  | "EXISTING"
  | "PENDING_REVIEW"
  | "NOT_ELIGIBLE";

export type InstitutionalCodeCoordinatorResult = {
  status: InstitutionalCodeCoordinatorStatus;
  code?: string;
  reason?: string;
};

export type InstitutionalCodeCoordinatorOptions = {
  sourceEvent: string;
  authorizedByUserId?: number | null;
  correlationId?: string;
  incorporationType?: InstitutionalIncorporationType;
  authorizationReference?: string | null;
};

/**
 * Punto único de integración del generador con el flujo de incorporación.
 *
 * Solo actúa cuando la postulación ya está COMPLETED y el flag institucional
 * está habilitado. Con los flags por defecto (false) no lee ni escribe nada.
 * No se invoca desde activación de cuenta, cambio de correo ni aprovisionamiento.
 */
export class InstitutionalIncorporationCodeCoordinator {
  public constructor(
    private readonly db: PrismaClient = prisma,
    private readonly generator: Pick<InstitutionalAssociateCodeService, "generate"> = institutionalAssociateCodeService,
  ) {}

  public async ensureCodeForCompletedApplication(
    applicationId: number,
    options: InstitutionalCodeCoordinatorOptions,
  ): Promise<InstitutionalCodeCoordinatorResult> {
    if (!isInstitutionalCodeGenerationEnabled()) return { status: "DISABLED" };

    const application = await this.db.membershipApplication.findUnique({
      where: { id: applicationId },
      select: {
        id: true,
        personId: true,
        status: true,
        deletedAt: true,
        affiliateType: true,
        associateIntegration: { select: { status: true, externalAssociateCode: true } },
      },
    });
    if (!application || application.deletedAt || application.status !== "COMPLETED" || application.personId == null) {
      return { status: "NOT_ELIGIBLE", reason: "APPLICATION_NOT_COMPLETED" };
    }

    if (
      application.associateIntegration?.status === "SYNCED" &&
      application.associateIntegration.externalAssociateCode != null
    ) {
      await this.resolvePendingAlert(application.id);
      return {
        status: "EXISTING",
        code: String(application.associateIntegration.externalAssociateCode).padStart(5, "0"),
        reason: "SIE_INTEGRATION_EXISTING",
      };
    }

    let incorporationType: InstitutionalIncorporationType = options.incorporationType ?? "NEW";
    let authorizationReference: string | null = options.authorizationReference ?? null;

    // Reincorporación: si la persona tiene historial SIE terminal (X/R/U/F) el
    // nuevo código debe emitirse como REINGRESO, respaldado por la aprobación de
    // Comité de ESTA postulación. Si aún no hay aprobación, no se emite código.
    if (incorporationType !== "REINGRESO") {
      const terminalRecord = await this.db.sieAssociateRecord.findFirst({
        where: {
          personId: application.personId,
          linkStatus: "LINKED",
          category: { code: { in: [...REINCORPORABLE_SIE_CATEGORY_CODES] } },
        },
        select: { id: true },
      });
      if (terminalRecord) {
        const committeeValidation = await this.db.membershipValidation.findFirst({
          where: {
            applicationId: application.id,
            department: { code: "COMITE" },
            status: { in: [ValidationStatus.APPROVED, ValidationStatus.RESOLVED] },
          },
          orderBy: { validatedAt: "desc" },
          select: { id: true },
        });
        if (!committeeValidation) {
          await this.markPendingAlert(application.id).catch(() => undefined);
          return { status: "PENDING_REVIEW", reason: "REINGRESO_COMMITTEE_REQUIRED" };
        }
        incorporationType = "REINGRESO";
        authorizationReference = `COMMITTEE:${committeeValidation.id}`;
      }
    }

    try {
      const result = await this.generator.generate({
        personId: application.personId,
        incorporationKey: `APPLICATION:${application.id}`,
        applicationId: application.id,
        sourceType: application.affiliateType === "STUDENT" ? "E" : "A",
        incorporationType,
        authorizationReference,
        actor: {
          system: true,
          source: options.sourceEvent,
          authorizedByUserId: options.authorizedByUserId ?? null,
        },
        correlationId: options.correlationId,
      });
      await this.resolvePendingAlert(application.id);
      return {
        status: result.created ? "GENERATED" : "EXISTING",
        code: result.code,
        reason: result.reason,
      };
    } catch (error) {
      if (error instanceof InstitutionalCodeGenerationError) {
        await this.auditPending(application.id, application.personId, options, error.code);
        return { status: "PENDING_REVIEW", reason: error.code };
      }
      throw error;
    }
  }

  private alertKey(applicationId: number): string {
    return `INSTITUTIONAL_CODE_PENDING:${applicationId}`;
  }

  private async markPendingAlert(applicationId: number): Promise<void> {
    await this.db.operationalAlertTracking.upsert({
      where: { alertKey: this.alertKey(applicationId) },
      update: { lastDetectedAt: new Date(), status: "ACTIVE" },
      create: {
        alertKey: this.alertKey(applicationId),
        applicationId,
        type: "INSTITUTIONAL_CODE_PENDING",
        severity: "HIGH",
        status: "ACTIVE",
      },
    });
  }

  private async resolvePendingAlert(applicationId: number): Promise<void> {
    await this.db.operationalAlertTracking.updateMany({
      where: { alertKey: this.alertKey(applicationId), status: { not: "RESOLVED" } },
      data: { status: "RESOLVED", resolvedAt: new Date() },
    });
  }

  private async auditPending(
    applicationId: number,
    personId: number,
    options: InstitutionalCodeCoordinatorOptions,
    reason: string,
  ): Promise<void> {
    try {
      await this.markPendingAlert(applicationId);
    } catch {
      // La alerta es complementaria; la auditoría sigue siendo la fuente de verdad.
    }
    try {
      await this.db.auditLog.create({
        data: {
          traceId: options.correlationId ?? null,
          userId: options.authorizedByUserId ?? null,
          action: "INSTITUTIONAL_CODE_ASSIGNMENT_PENDING",
          entity: "MembershipApplication",
          entityId: String(applicationId),
          newValues: {
            applicationId,
            personId,
            reason,
            sourceEvent: options.sourceEvent,
            authorizedByUserId: options.authorizedByUserId ?? null,
          },
        },
      });
    } catch {
      // No se interrumpe el flujo de incorporación por un fallo de auditoría.
    }
  }
}

export const institutionalIncorporationCodeCoordinator = new InstitutionalIncorporationCodeCoordinator();
