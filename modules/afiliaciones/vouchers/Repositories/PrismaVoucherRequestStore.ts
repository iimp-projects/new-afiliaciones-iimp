import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { SieAssociateState } from "@/modules/afiliaciones/associates-integration/Models/AssociateIntegration";
import {
  BLOCKING_VOUCHER_STATUSES,
  type VoucherConcept,
  type VoucherPersonSource,
  type VoucherReconcileSummary,
  type VoucherRequestRecord,
  type VoucherServiceSelection,
  type VoucherStatusPatch,
} from "../Models/VoucherRequest";
import type { IVoucherRequestStore, VoucherTxScope } from "./Interfaces/IVoucherRequestStore";
import { syncQuotaMembershipCategory } from "@/modules/afiliaciones/quotas/Services/QuotaMembershipCategorySync";

export class PrismaVoucherRequestStore implements IVoucherRequestStore {
  constructor(private readonly db: PrismaClient = prisma) {}

  async loadPerson(personId: number): Promise<VoucherPersonSource | null> {
    const person = await this.db.person.findUnique({
      where: { id: personId },
      select: {
        id: true,
        documentType: true,
        documentNumber: true,
        firstName: true,
        paternalLastName: true,
        maternalLastName: true,
        gender: true,
        associateCode: true,
        addresses: { orderBy: [{ isPrimary: "desc" }], take: 1, select: { street: true } },
        contacts: { orderBy: [{ isPrimary: "desc" }], take: 3, select: { phoneNumber: true, email: true } },
        sieAssociateRecords: { where: { provider: { in: ["SIE", "AFILIACIONES"] } }, orderBy: { id: "asc" }, take: 1, select: { externalCode: true } },
        applications: {
          where: { status: "COMPLETED", deletedAt: null },
          orderBy: { id: "desc" },
          take: 1,
          select: {
            affiliateType: true,
            email: true,
            phone: true,
            payments: {
              where: { status: "PAID" },
              orderBy: { paymentDate: "desc" },
              take: 1,
              select: { billing: { select: { taxId: true, businessName: true, billingAddress: true, billingEmail: true, documentType: true, receiptType: true, billingContact: true } } },
            },
          },
        },
      },
    });
    if (!person) return null;
    const application = person.applications[0] ?? null;
    const contactPhone = person.contacts.find((contact) => contact.phoneNumber?.trim())?.phoneNumber ?? null;
    const contactEmail = person.contacts.find((contact) => contact.email?.trim())?.email ?? null;
    const billing = application?.payments[0]?.billing ?? null;
    return {
      personId: person.id,
      documentType: person.documentType,
      documentNumber: person.documentNumber,
      institutionalCode: person.sieAssociateRecords[0]?.externalCode ?? person.associateCode ?? null,
      firstName: person.firstName,
      paternalLastName: person.paternalLastName,
      maternalLastName: person.maternalLastName,
      gender: person.gender,
      address: person.addresses[0]?.street?.trim() || null,
      phone: application?.phone?.trim() || contactPhone?.trim() || null,
      email: application?.email?.trim() || contactEmail?.trim() || null,
      affiliateType: application?.affiliateType ?? null,
      billing: billing
        ? { taxId: billing.taxId, businessName: billing.businessName, billingAddress: billing.billingAddress, billingEmail: billing.billingEmail, documentType: billing.documentType, receiptType: billing.receiptType, billingContact: billing.billingContact }
        : null,
    };
  }

  async withPersonLock<T>(personId: number, fn: (scope: VoucherTxScope) => Promise<T>): Promise<T> {
    return this.db.$transaction(async (tx) => {
      const key = `voucher:${personId}`;
      let locked = false;
      for (let attempt = 0; attempt < 150 && !locked; attempt += 1) {
        const rows = await tx.$queryRaw<Array<{ locked: boolean }>>`SELECT pg_try_advisory_xact_lock(hashtext(${key})) AS locked`;
        locked = rows[0]?.locked === true;
        if (!locked) await new Promise((resolve) => setTimeout(resolve, 20));
      }
      if (!locked) throw new Error("VOUCHER_LOCK_TIMEOUT");
      const scope: VoucherTxScope = {
        listActiveByPerson: async () => {
          const rows = await tx.associateVoucherRequest.findMany({
            where: { personId, status: { in: [...BLOCKING_VOUCHER_STATUSES] } },
            orderBy: { id: "desc" },
            select: { id: true, status: true, operationNumber: true, voucher: true, services: true },
          });
          return rows.map((row) => ({ id: row.id, status: row.status, operationNumber: row.operationNumber, voucher: row.voucher, services: asSelection(row.services) }));
        },
        create: async (data) => {
          const created = await tx.associateVoucherRequest.create({
            data: {
              personId: data.input.personId,
              applicationId: data.input.applicationId ?? null,
              status: "PROCESSING",
              operationNumber: data.operationNumber,
              payloadHash: data.payloadHash,
              requestPayload: data.requestPayload as Prisma.InputJsonValue,
              tipoPago: data.input.tipoPago,
              totalAmount: new Prisma.Decimal(data.totalAmount),
              currency: data.currency,
              services: data.services as unknown as Prisma.InputJsonValue,
              attempts: 1,
              lastAttemptAt: new Date(),
              requestedByUserId: data.input.actorUserId,
            },
          });
          return mapRecord(created);
        },
      };
      return fn(scope);
    });
  }

  async updateStatus(id: number, patch: VoucherStatusPatch): Promise<VoucherRequestRecord> {
    const updated = await this.db.associateVoucherRequest.update({ where: { id }, data: patch as Prisma.AssociateVoucherRequestUpdateInput });
    return mapRecord(updated);
  }

  async findById(id: number): Promise<VoucherRequestRecord | null> {
    const row = await this.db.associateVoucherRequest.findUnique({ where: { id } });
    return row ? mapRecord(row) : null;
  }

  async findByOperationNumber(operationNumber: string): Promise<VoucherRequestRecord | null> {
    const row = await this.db.associateVoucherRequest.findUnique({ where: { operationNumber } });
    return row ? mapRecord(row) : null;
  }

  async listByPerson(personId: number): Promise<VoucherRequestRecord[]> {
    const rows = await this.db.associateVoucherRequest.findMany({ where: { personId }, orderBy: { id: "desc" }, take: 50 });
    return rows.map(mapRecord);
  }

  async applyVoucherToQuotas(personId: number, services: VoucherServiceSelection[], voucher: number | null, requestId: number, generatedAt: Date): Promise<number> {
    let updated = 0;
    for (const service of services) {
      const result = await this.db.associateQuota.updateMany({
        where: { personId, concept: service.concepto, year: service.anno, accountingStatus: { not: "FACTURADO" } },
        data: { accountingStatus: "EN_VOUCHER", voucherNumber: voucher, voucherRequestId: requestId, voucherGeneratedAt: generatedAt },
      });
      updated += result.count;
    }
    return updated;
  }

  async listReconcilable(limit: number): Promise<Array<{ id: number; personId: number }>> {
    const rows = await this.db.associateVoucherRequest.findMany({
      where: { status: "GENERATED", personId: { not: null } },
      orderBy: { updatedAt: "asc" },
      take: Math.max(1, Math.min(limit, 500)),
      select: { id: true, personId: true },
    });
    return rows.map((row) => ({ id: row.id, personId: row.personId as number }));
  }

  async reconcileFromState(personId: number, state: SieAssociateState): Promise<VoucherReconcileSummary> {
    const summary: VoucherReconcileSummary = { updated: 0, facturado: 0, enVoucher: 0, pendiente: 0 };
    if (state.status !== true) return summary;
    for (const quota of state.cuotas) {
      const concept = quota.concepto as VoucherConcept;
      const accountingStatus = quota.estadoContable === "Facturado" ? "FACTURADO" : quota.estadoContable === "EnVoucher" ? "EN_VOUCHER" : "PENDIENTE";
      const result = await this.db.associateQuota.updateMany({
        where: { personId, concept, year: quota.anno },
        data: {
          accountingStatus,
          ...(quota.docGSer ? { receiptSerie: quota.docGSer } : {}),
          ...(quota.docGNro ? { receiptNumber: quota.docGNro } : {}),
          ...(accountingStatus === "FACTURADO" && quota.fechaPago ? { paidAt: new Date(`${quota.fechaPago}T00:00:00.000Z`) } : {}),
          ...(quota.fechaInicio ? { periodStart: new Date(`${quota.fechaInicio}T00:00:00.000Z`) } : {}),
          ...(quota.fechaFin ? { periodEnd: new Date(`${quota.fechaFin}T00:00:00.000Z`) } : {}),
        },
      });
      summary.updated += result.count;
      if (accountingStatus === "FACTURADO") summary.facturado += 1;
      else if (accountingStatus === "EN_VOUCHER") summary.enVoucher += 1;
      else summary.pendiente += 1;
    }
    // Reutiliza el sync existente: promueve la categoría SIE local (elegibilidad)
    // cuando una cuota FACTURADA con periodo vigente lo justifica. Idempotente.
    try {
      await syncQuotaMembershipCategory(this.db, {
        personId,
        quotas: state.cuotas.filter((quota) => quota.concepto === "CUOTA").map((quota) => ({
          concept: "CUOTA" as const,
          membershipType: quota.tipo,
          paidAt: quota.estadoContable === "Facturado" && quota.fechaPago ? quota.fechaPago : null,
          periodStart: quota.fechaInicio || null,
          periodEnd: quota.fechaFin || null,
        })),
        syncedAt: new Date(),
      });
    } catch (error) {
      console.warn("[VOUCHER_RECONCILIATION] No se pudo sincronizar la categoría de membresía.", { errorName: error instanceof Error ? error.name : "unknown" });
    }
    return summary;
  }
}

function mapRecord(row: {
  id: number;
  personId: number | null;
  applicationId: number | null;
  status: VoucherRequestRecord["status"];
  operationNumber: string;
  payloadHash: string;
  requestPayload: Prisma.JsonValue;
  tipoPago: number;
  totalAmount: Prisma.Decimal;
  currency: string;
  services: Prisma.JsonValue;
  externalAssociateCode: number | null;
  ingreso: string | null;
  voucher: number | null;
  contable: Prisma.JsonValue | null;
  cuotas: Prisma.JsonValue | null;
  attempts: number;
  lastAttemptAt: Date | null;
  lastErrorHttpStatus: number | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  lastErrorIdentifier: string | null;
  requestedByUserId: number | null;
  generatedAt: Date | null;
  reconciledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): VoucherRequestRecord {
  return {
    id: row.id,
    personId: row.personId,
    applicationId: row.applicationId,
    status: row.status,
    operationNumber: row.operationNumber,
    payloadHash: row.payloadHash,
    requestPayload: row.requestPayload,
    tipoPago: row.tipoPago,
    totalAmount: row.totalAmount.toFixed(2),
    currency: row.currency,
    services: asSelection(row.services),
    externalAssociateCode: row.externalAssociateCode,
    ingreso: row.ingreso,
    voucher: row.voucher,
    contable: row.contable,
    cuotas: row.cuotas,
    attempts: row.attempts,
    lastAttemptAt: row.lastAttemptAt,
    lastErrorHttpStatus: row.lastErrorHttpStatus,
    lastErrorCode: row.lastErrorCode,
    lastErrorMessage: row.lastErrorMessage,
    lastErrorIdentifier: row.lastErrorIdentifier,
    requestedByUserId: row.requestedByUserId,
    generatedAt: row.generatedAt,
    reconciledAt: row.reconciledAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function asSelection(value: Prisma.JsonValue): VoucherServiceSelection[] {
  if (!Array.isArray(value)) return [];
  const result: VoucherServiceSelection[] = [];
  for (const item of value) {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      const record = item as Record<string, unknown>;
      const anno = Number(record.anno);
      if (!Number.isSafeInteger(anno)) continue;
      result.push({ concepto: record.concepto === "INSCRIPCION" ? "INSCRIPCION" : "CUOTA", anno });
    }
  }
  return result;
}
