import { EndorsementStatus, Gender, PaymentStatus, Prisma, ValidationStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { NotifyAsociadosApprovalService, type PendingReviewArea } from "./NotifyAsociadosApprovalService";
import { PENDING_REVIEW_AREA_LABELS, PENDING_REVIEW_RECIPIENTS } from "../Utils/pendingReviewRecipients";
import { compareExpedientesByStatus } from "../Utils/expedienteOrder";

const PENDING_VALIDATION_STATUSES = ["PENDING", "UNDER_EVALUATION"] as const;
const PENDING_AREAS: PendingReviewArea[] = ["LOGISTICA", "ASOCIADOS", "COMITE"];
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const PENDING_REVIEWS_PAGE_SIZE = 10;
export const PENDING_REVIEW_EMAIL_ACTION = "PENDING_REVIEW_EMAIL_SENT";

export type PendingReviewSendMode = "SINGLE" | "BULK_SELECTED" | "BULK_FILTERED";

export class PendingReviewNotificationError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export type PendingReviewItem = {
  applicationId: number;
  applicationCode: string;
  applicantName: string;
  documentType: string;
  documentNumber: string;
  affiliateType: string;
  applicationStatus: string;
  area: PendingReviewArea;
  areaLabel: string;
  validationStatus: string;
  submittedAt: string | null;
  pendingSince: string;
  sendCount: number;
};

export type PendingReviewFilters = {
  search?: string;
  area?: PendingReviewArea;
  status?: string;
  modality?: string;
  logisticValidation?: string;
  associateValidation?: string;
  comiteValidation?: string;
  legalValidation?: string;
  comunicacionesValidation?: string;
  endorsementStatus?: string;
  paymentStatus?: string;
  gender?: string;
  countryId?: number;
  universityId?: number;
  company?: string;
  evaluatorId?: number;
  validationStatus?: "PENDING" | "UNDER_EVALUATION";
  dateFrom?: string;
  dateTo?: string;
  orderBy?: "recent" | "oldest" | "priority";
  page?: number;
  pageSize?: number;
};

export type PendingReviewListResult = {
  data: PendingReviewItem[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
};

export type BulkNotifyResult = {
  total: number;
  sent: number;
  failed: Array<{ applicationId: number; area: PendingReviewArea; error: string }>;
};

export type PendingReviewHistoryFilters = {
  search?: string;
  area?: PendingReviewArea;
  applicationId?: number;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
};

export type PendingReviewHistoryItem = {
  id: string;
  applicationId: number | null;
  applicationCode: string | null;
  applicantName: string | null;
  area: PendingReviewArea | null;
  areaLabel: string | null;
  sentAt: string;
  sentBy: string | null;
  mode: PendingReviewSendMode | null;
  recipients: string[];
};

export type PendingReviewHistoryResult = {
  data: PendingReviewHistoryItem[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
};

export function isPendingReviewArea(value: unknown): value is PendingReviewArea {
  return value === "LOGISTICA" || value === "ASOCIADOS" || value === "COMITE";
}

function normalizeRecipients(raw: readonly string[] | undefined, fallback: readonly string[]): string[] {
  const source = raw && raw.length > 0 ? raw : fallback;
  const result: string[] = [];
  for (const value of source) {
    const email = String(value).trim();
    if (!email) continue;
    if (!EMAIL_PATTERN.test(email)) {
      throw new PendingReviewNotificationError(`El destinatario "${email}" no tiene un formato de correo válido.`, 400);
    }
    const normalized = email.toLowerCase();
    if (!result.includes(normalized)) result.push(normalized);
  }
  if (result.length === 0) {
    throw new PendingReviewNotificationError("Selecciona al menos un destinatario válido.", 400);
  }
  return result;
}

function parseDate(value: string | undefined, endOfDay = false): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export class PendingReviewNotificationService {
  constructor(
    private readonly notifier: Pick<NotifyAsociadosApprovalService, "executePendingReview"> = new NotifyAsociadosApprovalService(),
  ) {}

  private buildPendingWhere(filters: PendingReviewFilters): Prisma.MembershipValidationWhereInput {
    const search = filters.search?.trim() ?? "";
    const dateFrom = parseDate(filters.dateFrom);
    const dateTo = parseDate(filters.dateTo, true);
    const applicationWhere: Prisma.MembershipApplicationWhereInput = {
      deletedAt: null,
      ...(filters.status && filters.status !== "Todos" ? { status: filters.status as Prisma.EnumApplicationStatusFilter["equals"] } : {}),
      ...(filters.modality && filters.modality !== "Todos" ? { affiliateType: filters.modality as Prisma.EnumAffiliateTypeFilter["equals"] } : {}),
      ...(dateFrom || dateTo
        ? {
            submittedAt: {
              ...(dateFrom ? { gte: dateFrom } : {}),
              ...(dateTo ? { lte: dateTo } : {}),
            },
          }
        : {}),
      ...(search
        ? {
            OR: [
              { applicationCode: { contains: search, mode: "insensitive" } },
              { documentNumber: { contains: search, mode: "insensitive" } },
              {
                person: {
                  is: {
                    OR: [
                      { firstName: { contains: search, mode: "insensitive" } },
                      { paternalLastName: { contains: search, mode: "insensitive" } },
                      { maternalLastName: { contains: search, mode: "insensitive" } },
                    ],
                  },
                },
              },
            ],
          }
        : {}),
    };

    const areaConditions: Prisma.MembershipApplicationWhereInput[] = [];
    const selectedPendingAreas: PendingReviewArea[] = [];
    const addAreaValidation = (code: string, area: PendingReviewArea | null, status: string | undefined) => {
      if (!status || status === "Todos") return;
      areaConditions.push({
        validations: {
          some: { department: { code }, status: status as ValidationStatus },
        },
      });
      if (area && ["PENDING", "UNDER_EVALUATION"].includes(status)) selectedPendingAreas.push(area);
    };
    addAreaValidation("LOGISTICA", "LOGISTICA", filters.logisticValidation);
    addAreaValidation("ASOCIADOS", "ASOCIADOS", filters.associateValidation);
    addAreaValidation("COMITE", "COMITE", filters.comiteValidation);
    addAreaValidation("LEGAL", null, filters.legalValidation);
    addAreaValidation("COMUNICACIONES", null, filters.comunicacionesValidation);
    if (filters.endorsementStatus && filters.endorsementStatus !== "Todos") {
      areaConditions.push({ approvals: { some: { status: filters.endorsementStatus as EndorsementStatus } } });
    }
    if (filters.paymentStatus && filters.paymentStatus !== "Todos") {
      areaConditions.push({ payments: { some: { status: filters.paymentStatus as PaymentStatus } } });
    }
    if (filters.gender && filters.gender !== "Todos") {
      areaConditions.push({ person: { gender: filters.gender as Gender } });
    }
    if (filters.countryId) areaConditions.push({ person: { addresses: { some: { countryId: filters.countryId } } } });
    if (filters.universityId) areaConditions.push({ person: { academicInfos: { some: { universityId: filters.universityId } } } });
    if (filters.company && filters.company !== "Todos") {
      areaConditions.push({
        OR: [
          { draftData: { path: ["employmentInformation", "companyName"], string_contains: filters.company } },
          { person: { employmentInfos: { some: { company: { name: { contains: filters.company, mode: "insensitive" } } } } } },
        ],
      });
    }
    if (filters.evaluatorId) {
      areaConditions.push({
        OR: [
          { validations: { some: { validatedById: filters.evaluatorId } } },
          { areaValidations: { some: { validatedById: filters.evaluatorId } } },
        ],
      });
    }
    if (areaConditions.length > 0) applicationWhere.AND = areaConditions;

    const departmentFilter: Prisma.MembershipValidationWhereInput["department"] = filters.area
      ? { code: filters.area }
      : selectedPendingAreas.length > 0
        ? { code: { in: [...new Set(selectedPendingAreas)] } }
        : { code: { in: PENDING_AREAS } };

    return {
      status: filters.validationStatus ? filters.validationStatus : { in: [...PENDING_VALIDATION_STATUSES] },
      department: departmentFilter,
      application: applicationWhere,
    };
  }

  private isComiteReadyForReview(application: {
    affiliateType: string;
    validations: Array<{ status: string; department: { code: string } }>;
    approvals: Array<{ status: string }>;
  }): boolean {
    const logistica = application.validations.find((validation) => validation.department.code === "LOGISTICA");
    const asociados = application.validations.find((validation) => validation.department.code === "ASOCIADOS");
    const logisticaOk = ["APPROVED", "RESOLVED"].includes(logistica?.status ?? "");
    const asociadosOk = ["APPROVED", "RESOLVED"].includes(asociados?.status ?? "");
    const avalesOk = application.affiliateType === "STUDENT"
      || application.approvals.filter((approval) => approval.status === "APPROVED").length >= 2;
    return logisticaOk && asociadosOk && avalesOk;
  }

  async listPending(filters: PendingReviewFilters = {}): Promise<PendingReviewListResult> {
    const page = Number.isSafeInteger(filters.page) && (filters.page as number) > 0 ? (filters.page as number) : 1;
    const pageSize = PENDING_REVIEWS_PAGE_SIZE;
    const where = this.buildPendingWhere(filters);

    const rows = await prisma.membershipValidation.findMany({
      where,
      select: {
        status: true,
        createdAt: true,
        updatedAt: true,
        department: { select: { code: true, name: true } },
        application: {
          select: {
            id: true,
            applicationCode: true,
            documentType: true,
            documentNumber: true,
            affiliateType: true,
            status: true,
            createdAt: true,
            submittedAt: true,
            person: { select: { firstName: true, paternalLastName: true, maternalLastName: true } },
            validations: { select: { status: true, department: { select: { code: true } } } },
            approvals: { select: { status: true } },
          },
        },
      },
      orderBy: { updatedAt: filters.orderBy === "oldest" ? "asc" : "desc" },
    });

    const eligibleRows = rows
      .filter((row): row is typeof row & { department: { code: PendingReviewArea; name: string } } => isPendingReviewArea(row.department.code))
      .filter((row) => row.department.code !== "COMITE" || this.isComiteReadyForReview(row.application));
    if (filters.orderBy === "priority") {
      eligibleRows.sort((left, right) => compareExpedientesByStatus(left.application, right.application, "desc"));
    }
    const total = eligibleRows.length;
    const pageRows = eligibleRows.slice((page - 1) * pageSize, page * pageSize);

    const pageApplicationIds = [...new Set(pageRows.map((row) => row.application.id))];
    const sendCounts = new Map<string, number>();
    if (pageApplicationIds.length > 0) {
      const logs = await prisma.auditLog.findMany({
        where: {
          action: PENDING_REVIEW_EMAIL_ACTION,
          entity: "MembershipApplication",
          entityId: { in: pageApplicationIds.map(String) },
        },
        select: { entityId: true, newValues: true },
      });
      for (const log of logs) {
        const values = asRecord(log.newValues);
        if (!log.entityId || !isPendingReviewArea(values.area)) continue;
        const key = `${log.entityId}:${values.area}`;
        sendCounts.set(key, (sendCounts.get(key) ?? 0) + 1);
      }
    }

    const data = pageRows
      .map((row) => {
        const person = row.application.person;
        const applicantName = [person?.firstName, person?.paternalLastName, person?.maternalLastName].filter(Boolean).join(" ") || "Postulante";
        return {
          applicationId: row.application.id,
          applicationCode: row.application.applicationCode,
          applicantName,
          documentType: row.application.documentType,
          documentNumber: row.application.documentNumber,
          affiliateType: row.application.affiliateType,
          applicationStatus: row.application.status,
          area: row.department.code,
          areaLabel: PENDING_REVIEW_AREA_LABELS[row.department.code],
          validationStatus: row.status,
          submittedAt: row.application.submittedAt ? row.application.submittedAt.toISOString() : null,
          pendingSince: row.updatedAt.toISOString(),
          sendCount: sendCounts.get(`${row.application.id}:${row.department.code}`) ?? 0,
        };
      });

    return {
      data,
      meta: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    };
  }

  async notify(
    applicationId: number,
    area: PendingReviewArea,
    sentBy?: string,
    mode: PendingReviewSendMode = "SINGLE",
    recipients?: string[],
  ): Promise<void> {
    const validation = await prisma.membershipValidation.findFirst({
      where: { applicationId, department: { code: area } },
      select: { status: true },
    });
    if (!validation) {
      throw new PendingReviewNotificationError("El expediente no tiene una validación registrada para esa área.", 404);
    }
    if (!(PENDING_VALIDATION_STATUSES as readonly string[]).includes(validation.status)) {
      throw new PendingReviewNotificationError("El expediente ya no está pendiente de revisión en esa área.", 409);
    }
    if (area === "COMITE") {
      const application = await prisma.membershipApplication.findUnique({
        where: { id: applicationId },
        select: {
          affiliateType: true,
          validations: { select: { status: true, department: { select: { code: true } } } },
          approvals: { select: { status: true } },
        },
      });
      if (!application || !this.isComiteReadyForReview(application)) {
        throw new PendingReviewNotificationError(
          "El expediente aún no cuenta con la revisión/aprobación de Logística, Atención al Asociado y Avales para enviarse al Comité.",
          409,
        );
      }
    }
    const targetRecipients = normalizeRecipients(recipients, PENDING_REVIEW_RECIPIENTS[area]);
    await this.notifier.executePendingReview(applicationId, area, sentBy, targetRecipients);
    await prisma.auditLog.create({
      data: {
        action: PENDING_REVIEW_EMAIL_ACTION,
        entity: "MembershipApplication",
        entityId: String(applicationId),
        newValues: {
          area,
          areaLabel: PENDING_REVIEW_AREA_LABELS[area],
          sentBy: sentBy ?? null,
          mode,
          recipients: targetRecipients,
        },
      },
    });
  }

  async notifyBulk(
    targets: Array<{ applicationId: number; area: PendingReviewArea }>,
    sentBy?: string,
    mode: "BULK_SELECTED" | "BULK_FILTERED" = "BULK_SELECTED",
    recipients?: string[],
  ): Promise<BulkNotifyResult> {
    const unique = new Map<string, { applicationId: number; area: PendingReviewArea }>();
    for (const target of targets) {
      const key = `${target.applicationId}:${target.area}`;
      if (!unique.has(key)) unique.set(key, target);
    }
    let sharedRecipients: string[] | undefined;
    if (recipients && recipients.length > 0) {
      sharedRecipients = normalizeRecipients(recipients, PENDING_REVIEW_RECIPIENTS.LOGISTICA);
    }
    const failed: BulkNotifyResult["failed"] = [];
    let sent = 0;
    for (const target of unique.values()) {
      try {
        await this.notify(target.applicationId, target.area, sentBy, mode, sharedRecipients);
        sent += 1;
      } catch (error) {
        failed.push({
          applicationId: target.applicationId,
          area: target.area,
          error: error instanceof Error ? error.message : "No se pudo enviar el correo.",
        });
      }
    }
    return { total: unique.size, sent, failed };
  }

  async notifyFiltered(filters: PendingReviewFilters, sentBy?: string, recipients?: string[]): Promise<BulkNotifyResult> {
    const rows = await prisma.membershipValidation.findMany({
      where: this.buildPendingWhere(filters),
      select: {
        applicationId: true,
        department: { select: { code: true } },
        application: {
          select: {
            affiliateType: true,
            validations: { select: { status: true, department: { select: { code: true } } } },
            approvals: { select: { status: true } },
          },
        },
      },
      orderBy: { updatedAt: filters.orderBy === "oldest" ? "asc" : "desc" },
    });
    const targets = rows
      .filter((row): row is typeof row & { department: { code: PendingReviewArea } } => isPendingReviewArea(row.department.code))
      .filter((row) => row.department.code !== "COMITE" || this.isComiteReadyForReview(row.application))
      .map((row) => ({ applicationId: row.applicationId, area: row.department.code }));
    return this.notifyBulk(targets, sentBy, "BULK_FILTERED", recipients);
  }

  async listHistory(filters: PendingReviewHistoryFilters = {}): Promise<PendingReviewHistoryResult> {
    const page = Number.isSafeInteger(filters.page) && (filters.page as number) > 0 ? (filters.page as number) : 1;
    const pageSize = PENDING_REVIEWS_PAGE_SIZE;
    const dateFrom = parseDate(filters.dateFrom);
    const dateTo = parseDate(filters.dateTo, true);
    const search = filters.search?.trim().toLowerCase() ?? "";

    const applicationIdFilter = Number.isSafeInteger(filters.applicationId) && (filters.applicationId as number) > 0
      ? String(filters.applicationId)
      : null;

    const logs = await prisma.auditLog.findMany({
      where: {
        action: PENDING_REVIEW_EMAIL_ACTION,
        entity: "MembershipApplication",
        ...(applicationIdFilter ? { entityId: applicationIdFilter } : {}),
        ...(dateFrom || dateTo
          ? {
              createdAt: {
                ...(dateFrom ? { gte: dateFrom } : {}),
                ...(dateTo ? { lte: dateTo } : {}),
              },
            }
          : {}),
      },
      orderBy: { createdAt: "desc" },
      select: { id: true, entityId: true, createdAt: true, newValues: true },
    });

    const applicationIds = [...new Set(logs.map((log) => Number(log.entityId)).filter((id) => Number.isSafeInteger(id) && id > 0))];
    const applications = applicationIds.length
      ? await prisma.membershipApplication.findMany({
          where: { id: { in: applicationIds } },
          select: {
            id: true,
            applicationCode: true,
            person: { select: { firstName: true, paternalLastName: true, maternalLastName: true } },
          },
        })
      : [];
    const applicationById = new Map(applications.map((application) => [application.id, application]));

    const allItems: PendingReviewHistoryItem[] = logs
      .map((log) => {
        const values = asRecord(log.newValues);
        const area = isPendingReviewArea(values.area) ? values.area : null;
        const applicationId = Number(log.entityId);
        const application = Number.isSafeInteger(applicationId) ? applicationById.get(applicationId) : undefined;
        const person = application?.person;
        const applicantName = [person?.firstName, person?.paternalLastName, person?.maternalLastName].filter(Boolean).join(" ") || null;
        const mode = typeof values.mode === "string" && ["SINGLE", "BULK_SELECTED", "BULK_FILTERED"].includes(values.mode)
          ? (values.mode as PendingReviewSendMode)
          : null;
        const recipients = Array.isArray(values.recipients)
          ? values.recipients.filter((item): item is string => typeof item === "string")
          : [];
        return {
          id: log.id,
          applicationId: application?.id ?? (Number.isSafeInteger(applicationId) ? applicationId : null),
          applicationCode: application?.applicationCode ?? null,
          applicantName,
          area,
          areaLabel: area ? PENDING_REVIEW_AREA_LABELS[area] : null,
          sentAt: log.createdAt.toISOString(),
          sentBy: typeof values.sentBy === "string" && values.sentBy.trim() ? values.sentBy.trim() : null,
          mode,
          recipients,
        };
      })
      .filter((item) => !filters.area || item.area === filters.area)
      .filter((item) => {
        if (!search) return true;
        return `${item.applicantName ?? ""} ${item.applicationCode ?? ""} ${item.applicationId ?? ""}`.toLowerCase().includes(search);
      });

    const total = allItems.length;
    const data = allItems.slice((page - 1) * pageSize, page * pageSize);
    return {
      data,
      meta: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    };
  }
}
