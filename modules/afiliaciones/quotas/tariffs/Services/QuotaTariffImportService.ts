import { assertQuotaTariffsEnabled, assertQuotaTariffsWriteEnabled } from "../Config/QuotaTariffsConfig";
import {
  QuotaTariffError,
  type NormalizedTariff,
  type TariffImportExecution,
  type TariffImportPreview,
  type TariffIssue,
  type TariffPlanItem,
} from "../Models/QuotaTariff";
import type { Prisma } from "@prisma/client";
import type {
  IQuotaTariffRepository,
  QuotaTransaction,
  TariffImportIssueCreateData,
} from "../Repositories/Interfaces/IQuotaTariffRepository";
import type { QuotaTariffSource } from "./SieSqlServerTariffSource";
import { normalizeLegacyTariffs } from "./quotaTariffNormalizer";
import { planTariffImport } from "./quotaTariffImportPlanner";
import { sha256Json } from "./quotaTariffHash";

export type TariffImportActor = { id: number };
export type TariffImportMeta = { correlationId: string; endpoint?: string; httpMethod?: string };

type Dependencies = {
  assertEnabled?: () => void;
  assertWrite?: () => void;
  now?: () => Date;
};

function issueFromConflict(item: TariffPlanItem): TariffIssue {
  return {
    code: item.action,
    severity: "WARNING",
    legacyYear: item.tariff.year,
    legacyColumn: item.tariff.legacyColumn,
    message: item.reason ?? `Conflicto de importación: ${item.action}.`,
    payload: item.existing ? { existing: item.existing, source: item.tariff } : { source: item.tariff },
  };
}

function issueFromMissing(row: { year: number; membershipCategory: string; variant: string; currency: string }): TariffIssue {
  return {
    code: "LOCAL_NOT_IN_SOURCE",
    severity: "WARNING",
    legacyYear: row.year,
    legacyColumn: `${row.membershipCategory}/${row.variant}/${row.currency}`,
    message: "La tarifa local no aparece en la foto actual de ABTSO10; no se elimina.",
  };
}

export class QuotaTariffImportService {
  private readonly assertEnabled: () => void;
  private readonly assertWrite: () => void;
  private readonly now: () => Date;

  public constructor(
    private readonly repository: IQuotaTariffRepository,
    private readonly source: QuotaTariffSource,
    dependencies: Dependencies = {},
  ) {
    this.assertEnabled = dependencies.assertEnabled ?? assertQuotaTariffsEnabled;
    this.assertWrite = dependencies.assertWrite ?? assertQuotaTariffsWriteEnabled;
    this.now = dependencies.now ?? (() => new Date());
  }

  public async preview(): Promise<TariffImportPreview> {
    this.assertEnabled();
    const sourceRows = await this.source.fetchLegacyTariffs();
    const normalized = normalizeLegacyTariffs(sourceRows);
    const existing = await this.repository.listAll();
    const plan = planTariffImport(normalized.tariffs, existing);
    const missingIssues = plan.missingInSource.map(issueFromMissing);
    return {
      annualConfigurations: normalized.annualConfigurations,
      variantsPresent: normalized.variantsPresent,
      normalizedTariffs: normalized.tariffs.length,
      issues: [...normalized.issues, ...missingIssues, ...plan.items.filter((item) => item.action.startsWith("CONFLICT")).map(issueFromConflict)],
      counts: plan.counts,
      missingInSource: plan.missingInSource.length,
      sample: plan.items.slice(0, 50).map((item) => ({
        year: item.tariff.year,
        category: item.tariff.membershipCategory,
        variant: item.tariff.variant,
        amount: item.tariff.amount,
        currency: item.tariff.currency,
        action: item.action,
        reason: item.reason,
      })),
    };
  }

  public async execute(actor: TariffImportActor, meta: TariffImportMeta): Promise<TariffImportExecution> {
    this.assertWrite();
    const sourceRows = await this.source.fetchLegacyTariffs();
    const normalized = normalizeLegacyTariffs(sourceRows);
    const existing = await this.repository.listAll();
    const plan = planTariffImport(normalized.tariffs, existing);
    const run = await this.repository.createImportRun({
      source: "SIE_ABTSO10",
      status: "RUNNING",
      correlationId: meta.correlationId,
      requestedByUserId: actor.id,
      rowsRead: sourceRows.length,
      rowsExpected: normalized.tariffs.length,
    });

    const issues: TariffImportIssueCreateData[] = [
      ...normalized.issues.map((issue) => toIssueData(issue)),
      ...plan.items.filter((item) => item.action.startsWith("CONFLICT")).map((item) => toIssueData(issueFromConflict(item))),
      ...plan.missingInSource.map((row) => toIssueData(issueFromMissing(row))),
    ];

    let inserted = 0;
    let updated = 0;
    let unchanged = 0;
    let failed = 0;

    try {
      const result = await this.repository.transaction(async (tx) => {
        let insertedCount = 0;
        let updatedCount = 0;
        let unchangedCount = 0;
        let failedCount = 0;
        for (const item of plan.items) {
          if (item.action === "INSERT") {
            await this.insertTariff(tx, actor, item.tariff, meta);
            insertedCount += 1;
            continue;
          }
          if (item.action === "UPDATE" && item.existing) {
            await this.updateTariff(tx, actor, item.existing.id, item.existing, item.tariff, meta);
            updatedCount += 1;
            continue;
          }
          if (item.action === "UNCHANGED") {
            unchangedCount += 1;
            continue;
          }
          failedCount += 1;
        }
        if (failedCount > 0 || insertedCount > 0 || updatedCount > 0) {
          await this.repository.createAuditLog({
            userId: actor.id,
            action: "QUOTA_TARIFF_IMPORT",
            entity: "QuotaTariffImportRun",
            entityId: String(run.id),
            newValues: {
              source: "SIE_ABTSO10",
              inserted: insertedCount,
              updated: updatedCount,
              unchanged: unchangedCount,
              conflicts: failedCount,
            },
            traceId: meta.correlationId,
            endpoint: meta.endpoint,
            httpMethod: meta.httpMethod,
          }, tx);
        }
        return { insertedCount, updatedCount, unchangedCount, failedCount };
      });
      inserted = result.insertedCount;
      updated = result.updatedCount;
      unchanged = result.unchangedCount;
      failed = result.failedCount;
    } catch (error) {
      failed = normalized.tariffs.length;
      await this.repository.updateImportRun(run.id, {
        status: "FAILED",
        finishedAt: this.now(),
        rowsRead: sourceRows.length,
        rowsExpected: normalized.tariffs.length,
        rowsInserted: 0,
        rowsUpdated: 0,
        rowsUnchanged: 0,
        rowsSkipped: normalized.tariffs.length,
        rowsFailed: failed,
        summary: { error: error instanceof Error ? error.message : "Error desconocido" },
      });
      await this.repository.createIssues(run.id, issues);
      throw new QuotaTariffError("No se pudo completar la importación de tarifas; no se aplicó ningún cambio.", "INTERNAL", 503);
    }

    const conflicts = failed;
    const status = conflicts > 0 || normalized.issues.some((issue) => issue.severity === "ERROR")
      ? "PARTIAL"
      : "SUCCEEDED";
    await this.repository.updateImportRun(run.id, {
      status,
      finishedAt: this.now(),
      rowsRead: sourceRows.length,
      rowsExpected: normalized.tariffs.length,
      rowsInserted: inserted,
      rowsUpdated: updated,
      rowsUnchanged: unchanged,
      rowsSkipped: conflicts + normalized.issues.filter((issue) => issue.severity === "ERROR").length,
      rowsFailed: 0,
      summary: {
        annualConfigurations: normalized.annualConfigurations,
        variantsPresent: normalized.variantsPresent,
        normalizedTariffs: normalized.tariffs.length,
        counts: plan.counts,
        missingInSource: plan.missingInSource.length,
      },
    });
    await this.repository.createIssues(run.id, issues);

    return {
      runId: run.id,
      status,
      rowsRead: sourceRows.length,
      rowsExpected: normalized.tariffs.length,
      rowsInserted: inserted,
      rowsUpdated: updated,
      rowsUnchanged: unchanged,
      rowsSkipped: conflicts,
      rowsFailed: 0,
      conflicts,
      issues: [...normalized.issues, ...plan.items.filter((item) => item.action.startsWith("CONFLICT")).map(issueFromConflict), ...plan.missingInSource.map(issueFromMissing)],
    };
  }

  private async insertTariff(tx: QuotaTransaction, actor: TariffImportActor, tariff: NormalizedTariff, meta: TariffImportMeta): Promise<void> {
    const now = this.now();
    const row = await this.repository.createTariff({
      year: tariff.year,
      membershipCategory: tariff.membershipCategory,
      variant: tariff.variant,
      amount: tariff.amount,
      currency: tariff.currency,
      status: tariff.status,
      source: tariff.source,
      legacyTable: tariff.legacyTable,
      legacyYear: tariff.legacyYear,
      legacyColumn: tariff.legacyColumn,
      legacyCurrency: tariff.legacyCurrency,
      legacyImportedAt: now,
      createdByUserId: actor.id,
      updatedByUserId: actor.id,
    }, tx);
    await this.repository.createRevision({
      tariffId: row.id,
      previousAmount: null,
      newAmount: tariff.amount,
      previousCurrency: null,
      newCurrency: tariff.currency,
      previousStatus: null,
      newStatus: tariff.status,
      reason: "Importación desde ABTSO10",
      source: tariff.source,
      changedByUserId: actor.id,
      correlationId: meta.correlationId,
      payloadHash: sha256Json(tariff),
    }, tx);
  }

  private async updateTariff(
    tx: QuotaTransaction,
    actor: TariffImportActor,
    id: number,
    previous: { amount: string; currency: string; status: NormalizedTariff["status"] },
    tariff: NormalizedTariff,
    meta: TariffImportMeta,
  ): Promise<void> {
    await this.repository.updateTariff(id, {
      amount: tariff.amount,
      currency: tariff.currency,
      status: tariff.status,
      source: tariff.source,
      legacyTable: tariff.legacyTable,
      legacyYear: tariff.legacyYear,
      legacyColumn: tariff.legacyColumn,
      legacyCurrency: tariff.legacyCurrency,
      legacyImportedAt: this.now(),
      updatedByUserId: actor.id,
    }, tx);
    await this.repository.createRevision({
      tariffId: id,
      previousAmount: previous.amount,
      newAmount: tariff.amount,
      previousCurrency: previous.currency,
      newCurrency: tariff.currency,
      previousStatus: previous.status,
      newStatus: tariff.status,
      reason: "Reimportación desde ABTSO10",
      source: tariff.source,
      changedByUserId: actor.id,
      correlationId: meta.correlationId,
      payloadHash: sha256Json(tariff),
    }, tx);
  }
}

function toIssueData(issue: TariffIssue): TariffImportIssueCreateData {
  return {
    code: issue.code.slice(0, 60),
    severity: issue.severity,
    legacyYear: issue.legacyYear,
    legacyColumn: issue.legacyColumn,
    message: issue.message.slice(0, 500),
    payload: issue.payload as Prisma.InputJsonValue | undefined,
  };
}
