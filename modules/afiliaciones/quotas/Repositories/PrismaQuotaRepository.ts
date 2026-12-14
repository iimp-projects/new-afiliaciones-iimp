import { Prisma, type AssociateQuota, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { QuotaDomainError } from "../Models/QuotaErrors";
import type { AssociateQuotaRecord, NormalizedQuota, QuotaSyncWriteResult, QuotaUpsertAction } from "../Models/QuotaModels";
import type { ApplyFinancialPlanInput, ApplySuccessfulSyncInput, IFinancialQuotaRepository, IQuotaRepository, QuotaFinancialWriteResult, QuotaTransaction } from "./Interfaces/IQuotaRepository";
import { toDatabaseDate, toIsoDate, toQuotaRecord } from "./quotaRepositoryMappers";
import { planQuotaUpsert } from "../Services/QuotaUpsertPlanner";
import { compareFinancialDifferences } from "../Services/QuotaFinancialPlanner";
import { syncQuotaMembershipCategory } from "../Services/QuotaMembershipCategorySync";

export class PrismaQuotaRepository implements IQuotaRepository, IFinancialQuotaRepository {
  constructor(private readonly db: PrismaClient = prisma) {}

  async applySuccessfulSync(input: ApplySuccessfulSyncInput): Promise<QuotaSyncWriteResult> {
    const apply = async (tx: Prisma.TransactionClient): Promise<QuotaSyncWriteResult> => {
      let inserted = 0;
      let updated = 0;
      let unchanged = 0;
      const seenSourceKeys: string[] = [];

      for (const quota of input.quotas) {
        const action = await this.upsertOne(tx, quota, input);
        if (action === "INSERTED") inserted += 1;
        else if (action === "UPDATED") updated += 1;
        else unchanged += 1;
        seenSourceKeys.push(quota.sourceKey);
      }

      let markedNotPresent = 0;
      if (input.personId != null) {
        // SIE-QUOTAS-LOCAL-SOURCE-CUTOVER-01: las cuotas creadas localmente
        // (provider AFILIACIONES) no existen en el contrato SIE. Una
        // sincronizacion SIE posterior no debe ocultarlas ni marcarlas como
        // ausentes; se preservan intactas para no perder informacion creada
        // despues del cutover.
        const where: Prisma.AssociateQuotaWhereInput = { personId: input.personId, NOT: { provider: "AFILIACIONES" } };
        if (seenSourceKeys.length > 0) where.sourceKey = { notIn: seenSourceKeys };
        const result = await tx.associateQuota.updateMany({
          where,
          data: { isPresentInLastSuccessfulSync: false },
        });
        markedNotPresent = result.count;

        // Reincorporaciones: si una cuota vigente pagada indica Activo o
        // Estudiante, promover el registro SIE local que aún esté en una
        // categoría no vigente (X/R/U/F). Es idempotente y no degrada.
        await syncQuotaMembershipCategory(tx, {
          personId: input.personId,
          quotas: input.quotas,
          syncedAt: input.syncedAt,
        });
      }

      return { inserted, updated, unchanged, markedNotPresent };
    };

    return input.tx ? apply(input.tx) : this.db.$transaction(apply);
  }

  async findBySourceKey(sourceKey: string, tx?: QuotaTransaction): Promise<AssociateQuotaRecord | null> {
    const record = await this.client(tx).associateQuota.findUnique({ where: { sourceKey } });
    return record ? toQuotaRecord(record) : null;
  }

  async findByLegacyKey(legacyKey: string, tx?: QuotaTransaction): Promise<AssociateQuotaRecord | null> {
    const record = await this.client(tx).associateQuota.findUnique({ where: { legacyKey } });
    return record ? toQuotaRecord(record) : null;
  }

  async listFinancialByCode(code: string, tx?: QuotaTransaction): Promise<AssociateQuotaRecord[]> {
    // Incluye, además de las filas ya codificadas con `code`, las filas del
    // mismo titular que todavía no tienen código (p. ej. las 247 históricas).
    // Así el planificador puede emparejarlas por fallbackSourceKey y
    // enriquecerlas en vez de insertar una segunda obligación.
    const links = await this.client(tx).sieAssociateRecord.findMany({
      where: { externalCode: code, personId: { not: null } },
      select: { personId: true },
    });
    const personIds = [...new Set(links.map((link) => link.personId).filter((id): id is number => id != null))];
    const where: Prisma.AssociateQuotaWhereInput = {
      OR: [
        { socCod: code },
        { institutionalCode: code },
        ...(personIds.length > 0
          ? [{ personId: { in: personIds }, socCod: null, institutionalCode: null }]
          : []),
      ],
    };
    const records = await this.client(tx).associateQuota.findMany({
      where,
      orderBy: [{ year: "asc" }, { socPagIte: "asc" }],
    });
    return records.map(toQuotaRecord);
  }

  async applyFinancialPlan(input: ApplyFinancialPlanInput): Promise<QuotaFinancialWriteResult> {
    return this.db.$transaction(async (tx) => {
      let enriched = 0;
      let inserted = 0;
      let unchanged = 0;
      for (const update of input.updates) {
        // Revalidacion bajo lock: dos corridas concurrentes pueden planificar
        // el mismo ENRICH. La segunda debe ver la fila ya enriquecida y no
        // escribir ni auditar de nuevo.
        await tx.$queryRaw`SELECT id FROM associate_quotas WHERE id = ${update.existingId} FOR UPDATE`;
        const existing = await tx.associateQuota.findUnique({ where: { id: update.existingId } });
        if (!existing) throw new QuotaDomainError("QUOTA_NOT_FOUND", "La cuota local a enriquecer ya no existe.");
        const incoming = update.quota.financial;
        if (!incoming) throw new QuotaDomainError("INVALID_FINANCIAL_PAYLOAD", "La cuota no tiene payload financiero v2.");
        const existingRecord = toQuotaRecord(existing);
        const differences = compareFinancialDifferences(existingRecord, incoming);
        if (existingRecord.contractVersion === "v2" && existingRecord.legacyKey === incoming.legacyKey && differences.length === 0) {
          unchanged += 1;
          continue;
        }
        await tx.associateQuota.update({
          where: { id: update.existingId },
          data: this.financialUpdateData(update.quota, existing, input.syncedAt),
        });
        enriched += 1;
      }
      for (const insert of input.inserts) {
        try {
          await tx.associateQuota.create({ data: this.financialCreateData(insert.quota, insert.sourceKey, input) });
          inserted += 1;
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
            throw new QuotaDomainError("IDENTITY_CONFLICT", "La clave legacy o sourceKey ya existe; no se duplica la cuota.");
          }
          throw error;
        }
      }
      if (enriched + inserted > 0) {
        await tx.auditLog.create({
          data: {
            userId: input.actorUserId ?? null,
            action: "ASSOCIATE_QUOTA_FINANCIAL_ENRICHED",
            entity: "AssociateQuota",
            entityId: input.code,
            newValues: { code: input.code, enriched, inserted },
          },
        });
      }
      return { enriched, inserted, unchanged };
    });
  }

  async listByPersonId(personId: number, tx?: QuotaTransaction): Promise<AssociateQuotaRecord[]> {
    const records = await this.client(tx).associateQuota.findMany({
      where: { personId },
      orderBy: [{ year: "asc" }, { concept: "asc" }, { quotaNumber: "asc" }],
    });
    return records.map(toQuotaRecord);
  }

  private async upsertOne(tx: Prisma.TransactionClient, quota: NormalizedQuota, input: ApplySuccessfulSyncInput): Promise<QuotaUpsertAction> {
    const existing = await tx.associateQuota.findUnique({ where: { sourceKey: quota.sourceKey } });
    if (existing) {
      this.assertSamePerson(existing.personId, input.personId);
      return this.updateExisting(tx, existing, quota, input);
    }

    try {
      await tx.associateQuota.create({ data: this.createData(quota, input) });
      return "INSERTED";
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
      const raced = await tx.associateQuota.findUnique({ where: { sourceKey: quota.sourceKey } });
      if (!raced) throw error;
      this.assertSamePerson(raced.personId, input.personId);
      return this.updateExisting(tx, raced, quota, input);
    }
  }

  private async updateExisting(
    tx: Prisma.TransactionClient,
    existing: AssociateQuota,
    quota: NormalizedQuota,
    input: ApplySuccessfulSyncInput,
  ): Promise<QuotaUpsertAction> {
    if (existing.contractVersion === "v2" && existing.legacyKey && quota.financial == null) {
      await tx.associateQuota.update({
        where: { id: existing.id },
        data: { isPresentInLastSuccessfulSync: true, lastSeenAt: input.syncedAt },
      });
      return "UNCHANGED";
    }
    const action: QuotaUpsertAction = planQuotaUpsert(existing, quota);
    if (action === "UNCHANGED") {
      await tx.associateQuota.update({
        where: { id: existing.id },
        data: { isPresentInLastSuccessfulSync: true, lastSeenAt: input.syncedAt },
      });
      return action;
    }
    if (action === "UPDATED") {
      await tx.auditLog.create({
        data: {
          userId: input.actorUserId ?? null,
          action: "ASSOCIATE_QUOTA_UPDATED",
          entity: "AssociateQuota",
          entityId: String(existing.id),
          oldValues: {
            amount: existing.amount.toFixed(2),
            accountingStatus: existing.accountingStatus,
            paidAt: toIsoDate(existing.paidAt),
            sourcePayloadHash: existing.sourcePayloadHash,
          },
          newValues: {
            amount: quota.amount,
            accountingStatus: quota.accountingStatus,
            paidAt: quota.paidAt,
            sourcePayloadHash: quota.sourcePayloadHash,
          },
        },
      });
    }
    await tx.associateQuota.update({
      where: { id: existing.id },
      data: {
        personId: input.personId ?? existing.personId,
        institutionalCode: quota.institutionalCode ?? existing.institutionalCode ?? input.institutionalCode,
        provider: quota.provider,
        documentType: quota.documentType,
        documentNumberHash: quota.documentNumberHash,
        sourcePayloadHash: quota.sourcePayloadHash,
        concept: quota.concept,
        quotaNumber: quota.quotaNumber,
        year: quota.year,
        currency: quota.currency,
        amount: new Prisma.Decimal(quota.amount),
        accountingStatus: quota.accountingStatus,
        membershipType: quota.membershipType,
        // v1 no debe borrar la enriquecion v2 cuando su respuesta oculta fechas
        // de cuotas pendientes o documentos.
        paidAt: toDatabaseDate(quota.paidAt) ?? existing.paidAt,
        periodStart: toDatabaseDate(quota.periodStart) ?? existing.periodStart,
        periodEnd: toDatabaseDate(quota.periodEnd) ?? existing.periodEnd,
        receiptSerie: quota.receiptSerie ?? existing.receiptSerie,
        receiptNumber: quota.receiptNumber ?? existing.receiptNumber,
        isPresentInLastSuccessfulSync: true,
        lastSeenAt: input.syncedAt,
      },
    });
    return action;
  }

  private financialUpdateData(quota: NormalizedQuota, existing: AssociateQuota, syncedAt: Date): Prisma.AssociateQuotaUpdateInput {
    const financial = quota.financial;
    if (!financial) throw new QuotaDomainError("INVALID_FINANCIAL_PAYLOAD", "La cuota no tiene payload financiero v2.");
    return {
      institutionalCode: existing.institutionalCode ?? financial.socCod,
      sourcePayloadHash: quota.sourcePayloadHash,
      amount: new Prisma.Decimal(quota.amount),
      currency: quota.currency,
      accountingStatus: quota.accountingStatus,
      membershipType: quota.membershipType,
      paidAt: toDatabaseDate(financial.paidAt) ?? existing.paidAt,
      periodStart: toDatabaseDate(financial.periodStart) ?? existing.periodStart,
      periodEnd: toDatabaseDate(financial.periodEnd) ?? existing.periodEnd,
      receiptSerie: financial.documentSerie ?? existing.receiptSerie,
      receiptNumber: financial.documentNumber ?? existing.receiptNumber,
      orgCode: financial.orgCode,
      socCod: financial.socCod,
      socPagIte: financial.socPagIte,
      quotaType: financial.quotaType,
      // Preserva valores locales conocidos si SIE devuelve NULL (desconocido).
      originalAmount: financial.originalAmount == null ? existing.originalAmount : new Prisma.Decimal(financial.originalAmount),
      originalCurrency: financial.originalCurrency ?? existing.originalCurrency,
      currencyNormalized: financial.currencyNormalized ?? existing.currencyNormalized,
      paidAmount: financial.paidAmount == null ? existing.paidAmount : new Prisma.Decimal(financial.paidAmount),
      balanceAmount: financial.balanceAmount == null ? existing.balanceAmount : new Prisma.Decimal(financial.balanceAmount),
      financialStatus: financial.financialStatus,
      documentTypeCode: financial.documentTypeCode ?? existing.documentTypeCode,
      documentDate: toDatabaseDate(financial.documentDate) ?? existing.documentDate,
      legacyKey: financial.legacyKey,
      contractVersion: financial.contractVersion,
      serviceReferences: financial.serviceReferences as Prisma.InputJsonValue,
      financialDataQuality: financial.financialDataQuality as Prisma.InputJsonValue,
      financialEnrichedAt: syncedAt,
      isPresentInLastSuccessfulSync: true,
      lastSeenAt: syncedAt,
    };
  }

  private financialCreateData(quota: NormalizedQuota, sourceKey: string, input: ApplyFinancialPlanInput): Prisma.AssociateQuotaUncheckedCreateInput {
    const financial = quota.financial;
    if (!financial) throw new QuotaDomainError("INVALID_FINANCIAL_PAYLOAD", "La cuota no tiene payload financiero v2.");
    return {
      personId: input.personId,
      institutionalCode: financial.socCod,
      provider: quota.provider,
      documentType: quota.documentType,
      documentNumberHash: quota.documentNumberHash,
      sourceKey,
      sourcePayloadHash: quota.sourcePayloadHash,
      concept: quota.concept,
      quotaNumber: quota.quotaNumber,
      year: quota.year,
      currency: quota.currency,
      amount: new Prisma.Decimal(quota.amount),
      accountingStatus: quota.accountingStatus,
      membershipType: quota.membershipType,
      paidAt: toDatabaseDate(financial.paidAt),
      periodStart: toDatabaseDate(financial.periodStart),
      periodEnd: toDatabaseDate(financial.periodEnd),
      receiptSerie: financial.documentSerie,
      receiptNumber: financial.documentNumber,
      orgCode: financial.orgCode,
      socCod: financial.socCod,
      socPagIte: financial.socPagIte,
      quotaType: financial.quotaType,
      originalAmount: financial.originalAmount == null ? null : new Prisma.Decimal(financial.originalAmount),
      originalCurrency: financial.originalCurrency,
      currencyNormalized: financial.currencyNormalized,
      paidAmount: financial.paidAmount == null ? null : new Prisma.Decimal(financial.paidAmount),
      balanceAmount: financial.balanceAmount == null ? null : new Prisma.Decimal(financial.balanceAmount),
      financialStatus: financial.financialStatus,
      documentTypeCode: financial.documentTypeCode,
      documentDate: toDatabaseDate(financial.documentDate),
      legacyKey: financial.legacyKey,
      contractVersion: financial.contractVersion,
      serviceReferences: financial.serviceReferences as Prisma.InputJsonValue,
      financialDataQuality: financial.financialDataQuality as Prisma.InputJsonValue,
      financialEnrichedAt: input.syncedAt,
      isPresentInLastSuccessfulSync: true,
      lastSeenAt: input.syncedAt,
    };
  }

  private createData(quota: NormalizedQuota, input: ApplySuccessfulSyncInput): Prisma.AssociateQuotaUncheckedCreateInput {
    return {
      personId: input.personId,
      institutionalCode: quota.institutionalCode ?? input.institutionalCode,
      provider: quota.provider,
      documentType: quota.documentType,
      documentNumberHash: quota.documentNumberHash,
      sourceKey: quota.sourceKey,
      sourcePayloadHash: quota.sourcePayloadHash,
      concept: quota.concept,
      quotaNumber: quota.quotaNumber,
      year: quota.year,
      currency: quota.currency,
      amount: new Prisma.Decimal(quota.amount),
      accountingStatus: quota.accountingStatus,
      membershipType: quota.membershipType,
      paidAt: toDatabaseDate(quota.paidAt),
      periodStart: toDatabaseDate(quota.periodStart),
      periodEnd: toDatabaseDate(quota.periodEnd),
      receiptSerie: quota.receiptSerie,
      receiptNumber: quota.receiptNumber,
      isPresentInLastSuccessfulSync: true,
      lastSeenAt: input.syncedAt,
    };
  }

  private assertSamePerson(existingPersonId: number | null, incomingPersonId: number | null): void {
    if (existingPersonId != null && incomingPersonId != null && existingPersonId !== incomingPersonId) {
      throw new QuotaDomainError(
        "PERSON_MISMATCH",
        "La identidad de la cuota ya está vinculada a otra persona. No se reasignará automáticamente.",
      );
    }
  }

  private client(tx?: QuotaTransaction) {
    return tx ?? this.db;
  }
}
