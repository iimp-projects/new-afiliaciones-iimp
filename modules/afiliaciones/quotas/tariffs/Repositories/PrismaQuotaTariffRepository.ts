import { Prisma, type PrismaClient, type QuotaTariff } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TariffRecord } from "../Models/QuotaTariff";
import type {
  IQuotaTariffRepository,
  QuotaTransaction,
  TariffAuditCreateData,
  TariffCreateData,
  TariffImportIssueCreateData,
  TariffImportRunCreateData,
  TariffImportRunRecord,
  TariffImportRunUpdateData,
  TariffRevisionCreateData,
  TariffRevisionRecord,
  TariffUpdateData,
} from "./Interfaces/IQuotaTariffRepository";

type Db = PrismaClient | QuotaTransaction;

function mapTariff(row: QuotaTariff): TariffRecord {
  return {
    id: row.id,
    year: row.year,
    membershipCategory: row.membershipCategory,
    variant: row.variant,
    amount: row.amount.toFixed(4),
    currency: row.currency,
    source: row.source,
    status: row.status,
    legacyYear: row.legacyYear,
    legacyColumn: row.legacyColumn,
    legacyCurrency: row.legacyCurrency,
    updatedAt: row.updatedAt,
  };
}

export class PrismaQuotaTariffRepository implements IQuotaTariffRepository {
  public constructor(private readonly db: PrismaClient = prisma) {}

  public transaction<T>(fn: (tx: QuotaTransaction) => Promise<T>): Promise<T> {
    return this.db.$transaction(fn);
  }

  public async lockYear(year: number, tx: QuotaTransaction): Promise<void> {
    // pg_advisory_xact_lock devuelve void; se castea a text para que Prisma
    // pueda deserializar el resultado sin error de columna Unsupported.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(${year})::text AS locked`;
  }

  public async listAll(tx?: QuotaTransaction): Promise<TariffRecord[]> {
    const rows = await this.client(tx).quotaTariff.findMany({
      orderBy: [{ year: "desc" }, { membershipCategory: "asc" }, { variant: "asc" }, { currency: "asc" }],
    });
    return rows.map(mapTariff);
  }

  public async findById(id: number, tx?: QuotaTransaction): Promise<TariffRecord | null> {
    const row = await this.client(tx).quotaTariff.findUnique({ where: { id } });
    return row ? mapTariff(row) : null;
  }

  public async findByYear(year: number, tx?: QuotaTransaction): Promise<TariffRecord[]> {
    const rows = await this.client(tx).quotaTariff.findMany({
      where: { year },
      orderBy: [{ membershipCategory: "asc" }, { variant: "asc" }, { currency: "asc" }],
    });
    return rows.map(mapTariff);
  }

  public async createTariff(data: TariffCreateData, tx?: QuotaTransaction): Promise<TariffRecord> {
    const row = await this.client(tx).quotaTariff.create({
      data: {
        year: data.year,
        membershipCategory: data.membershipCategory,
        variant: data.variant,
        amount: new Prisma.Decimal(data.amount),
        currency: data.currency,
        status: data.status,
        source: data.source,
        legacyTable: data.legacyTable ?? null,
        legacyYear: data.legacyYear ?? null,
        legacyColumn: data.legacyColumn ?? null,
        legacyCurrency: data.legacyCurrency ?? null,
        legacyImportedAt: data.legacyImportedAt ?? null,
        createdByUserId: data.createdByUserId ?? null,
        updatedByUserId: data.updatedByUserId ?? null,
      },
    });
    return mapTariff(row);
  }

  public async updateTariff(id: number, data: TariffUpdateData, tx?: QuotaTransaction): Promise<TariffRecord> {
    const row = await this.client(tx).quotaTariff.update({
      where: { id },
      data: {
        amount: data.amount == null ? undefined : new Prisma.Decimal(data.amount),
        currency: data.currency,
        status: data.status,
        source: data.source,
        legacyTable: data.legacyTable,
        legacyYear: data.legacyYear,
        legacyColumn: data.legacyColumn,
        legacyCurrency: data.legacyCurrency,
        legacyImportedAt: data.legacyImportedAt,
        updatedByUserId: data.updatedByUserId,
      },
    });
    return mapTariff(row);
  }

  public async listRevisions(tariffId: number, tx?: QuotaTransaction): Promise<TariffRevisionRecord[]> {
    const rows = await this.client(tx).quotaTariffRevision.findMany({
      where: { tariffId },
      include: { tariff: true, changedBy: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
    });
    return rows.map(mapRevision);
  }

  public async listRevisionsByYear(year: number, tx?: QuotaTransaction): Promise<TariffRevisionRecord[]> {
    const rows = await this.client(tx).quotaTariffRevision.findMany({
      where: { tariff: { year } },
      include: { tariff: true, changedBy: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
    });
    return rows.map(mapRevision);
  }

  public async createRevision(data: TariffRevisionCreateData, tx?: QuotaTransaction): Promise<void> {
    await this.client(tx).quotaTariffRevision.create({
      data: {
        tariffId: data.tariffId,
        previousAmount: data.previousAmount == null ? null : new Prisma.Decimal(data.previousAmount),
        newAmount: new Prisma.Decimal(data.newAmount),
        previousCurrency: data.previousCurrency ?? null,
        newCurrency: data.newCurrency,
        previousStatus: data.previousStatus ?? null,
        newStatus: data.newStatus,
        reason: data.reason ?? null,
        source: data.source,
        changedByUserId: data.changedByUserId ?? null,
        correlationId: data.correlationId ?? null,
        payloadHash: data.payloadHash ?? null,
      },
    });
  }

  public async createImportRun(data: TariffImportRunCreateData): Promise<{ id: number }> {
    const row = await this.db.quotaTariffImportRun.create({
      data: {
        source: data.source,
        status: data.status,
        correlationId: data.correlationId ?? null,
        requestedByUserId: data.requestedByUserId ?? null,
        rowsRead: data.rowsRead ?? 0,
        rowsExpected: data.rowsExpected ?? 0,
      },
      select: { id: true },
    });
    return row;
  }

  public async updateImportRun(id: number, data: TariffImportRunUpdateData, tx?: QuotaTransaction): Promise<void> {
    await this.client(tx).quotaTariffImportRun.update({
      where: { id },
      data: {
        status: data.status,
        finishedAt: data.finishedAt,
        rowsRead: data.rowsRead,
        rowsExpected: data.rowsExpected,
        rowsInserted: data.rowsInserted,
        rowsUpdated: data.rowsUpdated,
        rowsUnchanged: data.rowsUnchanged,
        rowsSkipped: data.rowsSkipped,
        rowsFailed: data.rowsFailed,
        summary: data.summary ?? undefined,
      },
    });
  }

  public async listImportRuns(page: number, pageSize: number): Promise<{ runs: TariffImportRunRecord[]; total: number }> {
    const [rows, total] = await Promise.all([
      this.db.quotaTariffImportRun.findMany({
        orderBy: { id: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.db.quotaTariffImportRun.count(),
    ]);
    return { runs: rows.map(mapImportRun), total };
  }

  public async findImportRun(id: number): Promise<TariffImportRunRecord | null> {
    const row = await this.db.quotaTariffImportRun.findUnique({ where: { id } });
    return row ? mapImportRun(row) : null;
  }

  public async createIssues(runId: number, issues: readonly TariffImportIssueCreateData[], tx?: QuotaTransaction): Promise<void> {
    if (issues.length === 0) return;
    await this.client(tx).quotaTariffImportIssue.createMany({
      data: issues.map((issue) => ({
        runId,
        code: issue.code,
        severity: issue.severity,
        legacyYear: issue.legacyYear ?? null,
        legacyColumn: issue.legacyColumn ?? null,
        message: issue.message,
        payload: issue.payload as Prisma.InputJsonValue | undefined,
      })),
    });
  }

  public async createAuditLog(data: TariffAuditCreateData, tx?: QuotaTransaction): Promise<void> {
    await this.client(tx).auditLog.create({
      data: {
        userId: data.userId ?? null,
        action: data.action,
        entity: data.entity,
        entityId: data.entityId ?? null,
        oldValues: data.oldValues ?? undefined,
        newValues: data.newValues ?? undefined,
        traceId: data.traceId ?? null,
        endpoint: data.endpoint ?? null,
        httpMethod: data.httpMethod ?? null,
      },
    });
  }

  public async countQuotasByYearLocal(year: number, tx?: QuotaTransaction): Promise<number> {
    return this.client(tx).associateQuota.count({ where: { year } });
  }

  private client(tx?: QuotaTransaction): Db {
    return tx ?? this.db;
  }
}

function mapRevision(row: {
  id: number;
  tariffId: number;
  previousAmount: Prisma.Decimal | null;
  newAmount: Prisma.Decimal;
  previousCurrency: string | null;
  newCurrency: string;
  previousStatus: TariffRevisionRecord["previousStatus"];
  newStatus: TariffRevisionRecord["newStatus"];
  reason: string | null;
  source: TariffRevisionRecord["source"];
  changedByUserId: number | null;
  correlationId: string | null;
  createdAt: Date;
  tariff: { year: number; membershipCategory: TariffRevisionRecord["membershipCategory"]; variant: TariffRevisionRecord["variant"] };
  changedBy: { name: string | null } | null;
}): TariffRevisionRecord {
  return {
    id: row.id,
    tariffId: row.tariffId,
    previousAmount: row.previousAmount?.toFixed(4) ?? null,
    newAmount: row.newAmount.toFixed(4),
    previousCurrency: row.previousCurrency,
    newCurrency: row.newCurrency,
    previousStatus: row.previousStatus,
    newStatus: row.newStatus,
    reason: row.reason,
    source: row.source,
    changedByUserId: row.changedByUserId,
    changedByName: row.changedBy?.name ?? null,
    correlationId: row.correlationId,
    createdAt: row.createdAt,
    year: row.tariff.year,
    membershipCategory: row.tariff.membershipCategory,
    variant: row.tariff.variant,
  };
}

function mapImportRun(row: {
  id: number;
  source: TariffImportRunRecord["source"];
  status: TariffImportRunRecord["status"];
  startedAt: Date;
  finishedAt: Date | null;
  rowsRead: number;
  rowsExpected: number;
  rowsInserted: number;
  rowsUpdated: number;
  rowsUnchanged: number;
  rowsSkipped: number;
  rowsFailed: number;
  summary: unknown;
  correlationId: string | null;
  requestedByUserId: number | null;
}): TariffImportRunRecord {
  return { ...row };
}
