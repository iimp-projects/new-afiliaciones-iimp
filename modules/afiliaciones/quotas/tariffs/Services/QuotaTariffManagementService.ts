import { createHash } from "node:crypto";
import { Prisma, type QuotaTariffCategory, type QuotaTariffStatus, type QuotaTariffVariant } from "@prisma/client";
import { assertQuotaTariffsWriteEnabled } from "../Config/QuotaTariffsConfig";
import {
  MANUAL_TARIFF_CURRENCIES,
  QuotaTariffError,
  isValidYear,
  type TariffCurrency,
  type TariffRecord,
  type TariffYearConfig,
} from "../Models/QuotaTariff";
import type { IQuotaTariffRepository, QuotaTransaction } from "../Repositories/Interfaces/IQuotaTariffRepository";
import type { QuotaTariffSource } from "./SieSqlServerTariffSource";
import { compareDecimals, isNegativeDecimal, isZeroDecimal, normalizeDecimalString } from "./quotaTariffDecimal";
import { buildTariffYearConfig } from "./QuotaTariffQueryService";

export type TariffActor = { id: number };
export type TariffRequestMeta = { correlationId: string; endpoint?: string; httpMethod?: string };
export type YearConfigInput = {
  year: number;
  activo: string;
  colaborador: string | null;
  estudiante: string;
  currency: TariffCurrency;
  reason?: string;
  expectedUpdatedAt?: string;
};

type Dependencies = {
  source?: QuotaTariffSource;
  now?: () => Date;
  assertWrite?: () => void;
};

function hashPayload(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload), "utf8").digest("hex");
}

function validateYear(year: number): void {
  if (!isValidYear(year)) throw new QuotaTariffError("El año debe estar entre 1900 y 2100.", "INVALID_INPUT", 400);
}

function validateManualCurrency(currency: string): asserts currency is TariffCurrency {
  if (!MANUAL_TARIFF_CURRENCIES.includes(currency as TariffCurrency)) {
    throw new QuotaTariffError("La moneda permitida para mantenimiento manual es S/ (PEN).", "INVALID_INPUT", 400);
  }
}

function validateAmount(value: string, label: string, options: { allowZero: boolean; required?: boolean }): string {
  const normalized = normalizeDecimalString(value);
  if (normalized == null || (options.required !== false && value.trim() === "")) {
    throw new QuotaTariffError(`${label} no es un importe válido.`, "INVALID_INPUT", 400);
  }
  if (isNegativeDecimal(normalized)) {
    throw new QuotaTariffError(`${label} no puede ser negativo.`, "INVALID_INPUT", 400);
  }
  if (!options.allowZero && isZeroDecimal(normalized)) {
    throw new QuotaTariffError(`${label} debe ser mayor que cero.`, "INVALID_INPUT", 400);
  }
  return normalized;
}

function validateOptionalCollaborator(value: string | null, activo: string): string | null {
  if (value == null || value.trim() === "") return null;
  const normalized = normalizeDecimalString(value);
  if (normalized == null) throw new QuotaTariffError("La tarifa del colaborador no es un importe válido.", "INVALID_INPUT", 400);
  if (isNegativeDecimal(normalized)) throw new QuotaTariffError("La tarifa del colaborador no puede ser negativa.", "INVALID_INPUT", 400);
  if (isZeroDecimal(normalized)) return null;
  if (compareDecimals(normalized, activo) > 0) {
    throw new QuotaTariffError("La tarifa del colaborador no puede ser mayor que la del Activo.", "INVALID_INPUT", 400);
  }
  return normalized;
}

function validateConfig(input: YearConfigInput): { activo: string; colaborador: string | null; estudiante: string; currency: TariffCurrency; reason: string } {
  validateYear(input.year);
  validateManualCurrency(input.currency);
  const activo = validateAmount(input.activo, "La tarifa del Activo", { allowZero: false });
  const estudiante = validateAmount(input.estudiante, "La tarifa del Estudiante", { allowZero: true });
  const colaborador = validateOptionalCollaborator(input.colaborador, activo);
  return { activo, colaborador, estudiante, currency: input.currency, reason: input.reason?.trim() || "Mantenimiento de tarifas" };
}

function findRow(rows: readonly TariffRecord[], category: QuotaTariffCategory, variant: QuotaTariffVariant): TariffRecord | null {
  return rows.find((row) => row.membershipCategory === category && row.variant === variant) ?? null;
}

function currentOperational(rows: readonly TariffRecord[]): TariffRecord[] {
  return rows.filter((row) => row.membershipCategory !== "EG" && row.status !== "RETIRED");
}

function maxUpdatedAt(rows: readonly TariffRecord[]): Date | null {
  return rows.reduce<Date | null>((latest, row) => {
    const value = new Date(row.updatedAt);
    return latest == null || value > latest ? value : latest;
  }, null);
}

export class QuotaTariffManagementService {
  private readonly source?: QuotaTariffSource;
  private readonly now: () => Date;
  private readonly assertWrite: () => void;

  public constructor(
    private readonly repository: IQuotaTariffRepository,
    dependencies: Dependencies = {},
  ) {
    this.source = dependencies.source;
    this.now = dependencies.now ?? (() => new Date());
    this.assertWrite = dependencies.assertWrite ?? assertQuotaTariffsWriteEnabled;
  }

  public async createYearConfig(actor: TariffActor, input: YearConfigInput, meta: TariffRequestMeta): Promise<TariffYearConfig> {
    this.assertWrite();
    const config = validateConfig(input);
    return this.repository.transaction(async (tx) => {
      await this.repository.lockYear(input.year, tx);
      const existing = await this.repository.findByYear(input.year, tx);
      if (existing.some((row) => row.membershipCategory !== "EG")) {
        throw new QuotaTariffError(`Ya existe una configuración de tarifas para el año ${input.year}.`, "YEAR_ALREADY_EXISTS", 409);
      }
      const beforeConfig = existing.length > 0 ? buildTariffYearConfig(input.year, existing) : null;
      await this.createVariant(tx, actor, input.year, "ACTIVO", "STANDARD", config.activo, config.currency, config.reason, meta);
      if (config.colaborador != null) {
        await this.createVariant(tx, actor, input.year, "ACTIVO", "COLLABORATOR", config.colaborador, config.currency, config.reason, meta);
      }
      await this.createVariant(tx, actor, input.year, "ESTUDIANTE", "STUDENT", config.estudiante, config.currency, config.reason, meta);
      await this.repository.createAuditLog({
        userId: actor.id,
        action: "QUOTA_TARIFF_CREATE",
        entity: "QuotaTariff",
        entityId: String(input.year),
        oldValues: beforeConfig ? toAuditConfig(beforeConfig) : null,
        newValues: toAuditConfig({ year: input.year, activo: config.activo, colaborador: config.colaborador, estudiante: config.estudiante, currency: config.currency, status: "ACTIVE", updatedAt: this.now().toISOString(), rows: [] }),
        traceId: meta.correlationId,
        endpoint: meta.endpoint,
        httpMethod: meta.httpMethod,
      }, tx);
      const rows = await this.repository.findByYear(input.year, tx);
      return buildTariffYearConfig(input.year, rows);
    });
  }

  public async updateYearConfig(actor: TariffActor, input: YearConfigInput, meta: TariffRequestMeta): Promise<TariffYearConfig> {
    this.assertWrite();
    const config = validateConfig(input);
    return this.repository.transaction(async (tx) => {
      await this.repository.lockYear(input.year, tx);
      const existing = await this.repository.findByYear(input.year, tx);
      const operational = currentOperational(existing);
      if (input.expectedUpdatedAt && operational.length > 0) {
        const current = maxUpdatedAt(operational);
        if (!current || current.getTime() !== new Date(input.expectedUpdatedAt).getTime()) {
          throw new QuotaTariffError("La configuración cambió desde que se cargó. Recarga e inténtalo de nuevo.", "CONFLICT", 409);
        }
      }
      const beforeConfig = existing.length > 0 ? buildTariffYearConfig(input.year, existing) : null;
      await this.upsertVariant(tx, actor, input.year, "ACTIVO", "STANDARD", config.activo, config.currency, config.reason, meta);
      if (config.colaborador != null) {
        await this.upsertVariant(tx, actor, input.year, "ACTIVO", "COLLABORATOR", config.colaborador, config.currency, config.reason, meta);
      } else {
        await this.retireVariantIfPresent(tx, actor, input.year, "ACTIVO", "COLLABORATOR", config.reason, meta);
      }
      await this.upsertVariant(tx, actor, input.year, "ESTUDIANTE", "STUDENT", config.estudiante, config.currency, config.reason, meta);
      await this.repository.createAuditLog({
        userId: actor.id,
        action: "QUOTA_TARIFF_UPDATE",
        entity: "QuotaTariff",
        entityId: String(input.year),
        oldValues: beforeConfig ? toAuditConfig(beforeConfig) : null,
        newValues: toAuditConfig({ year: input.year, activo: config.activo, colaborador: config.colaborador, estudiante: config.estudiante, currency: config.currency, status: "ACTIVE", updatedAt: this.now().toISOString(), rows: [] }),
        traceId: meta.correlationId,
        endpoint: meta.endpoint,
        httpMethod: meta.httpMethod,
      }, tx);
      const rows = await this.repository.findByYear(input.year, tx);
      return buildTariffYearConfig(input.year, rows);
    });
  }

  public async retireYearConfig(actor: TariffActor, year: number, reason: string, meta: TariffRequestMeta): Promise<TariffYearConfig> {
    this.assertWrite();
    validateYear(year);
    const currentYear = this.now().getFullYear();
    if (year <= currentYear) {
      throw new QuotaTariffError(`La tarifa del ${year} no se retira: el año en curso y los pasados se conservan.`, "CONFLICT", 409);
    }
    const localQuotas = await this.repository.countQuotasByYearLocal(year);
    if (localQuotas > 0) {
      throw new QuotaTariffError(`La tarifa del ${year} tiene ${localQuotas} cuota(s) locales; no se retira.`, "IN_USE", 409);
    }
    return this.repository.transaction(async (tx) => {
      await this.repository.lockYear(year, tx);
      const existing = await this.repository.findByYear(year, tx);
      const operational = existing.filter((row) => row.membershipCategory !== "EG" && row.status !== "RETIRED");
      if (operational.length === 0) {
        throw new QuotaTariffError(`No hay tarifas activas para retirar en el año ${year}.`, "NOT_FOUND", 404);
      }
      for (const row of operational) {
        await this.repository.updateTariff(row.id, { status: "RETIRED", source: "MANUAL", updatedByUserId: actor.id }, tx);
        await this.repository.createRevision({
          tariffId: row.id,
          previousAmount: row.amount,
          newAmount: row.amount,
          previousCurrency: row.currency,
          newCurrency: row.currency,
          previousStatus: row.status,
          newStatus: "RETIRED",
          reason: reason.trim() || "Retiro de tarifa",
          source: "MANUAL",
          changedByUserId: actor.id,
          correlationId: meta.correlationId,
          payloadHash: hashPayload({ year, category: row.membershipCategory, variant: row.variant, status: "RETIRED" }),
        }, tx);
      }
      await this.repository.createAuditLog({
        userId: actor.id,
        action: "QUOTA_TARIFF_RETIRE",
        entity: "QuotaTariff",
        entityId: String(year),
        oldValues: { status: "ACTIVE", rows: operational.map((row) => row.id) },
        newValues: { status: "RETIRED", reason },
        traceId: meta.correlationId,
        endpoint: meta.endpoint,
        httpMethod: meta.httpMethod,
      }, tx);
      const rows = await this.repository.findByYear(year, tx);
      return buildTariffYearConfig(year, rows);
    });
  }

  public async updateSingleTariff(actor: TariffActor, id: number, input: { amount: string; currency?: TariffCurrency; reason: string }, meta: TariffRequestMeta): Promise<TariffRecord> {
    this.assertWrite();
    const row = await this.repository.findById(id);
    if (!row) throw new QuotaTariffError("La tarifa no existe.", "NOT_FOUND", 404);
    if (row.membershipCategory === "EG" || row.status === "INERT") {
      throw new QuotaTariffError("Las tarifas EG son históricas inertes y no se editan.", "EG_NOT_EDITABLE", 409);
    }
    const currency = input.currency ?? (row.currency as TariffCurrency);
    validateManualCurrency(currency);
    const amount = validateAmount(input.amount, "La tarifa", { allowZero: row.membershipCategory === "ESTUDIANTE" });
    if (row.membershipCategory === "ACTIVO" && row.variant === "COLLABORATOR") {
      const rows = await this.repository.findByYear(row.year);
      const activo = findRow(rows, "ACTIVO", "STANDARD");
      if (activo && compareDecimals(amount, activo.amount) > 0) {
        throw new QuotaTariffError("La tarifa del colaborador no puede ser mayor que la del Activo.", "INVALID_INPUT", 400);
      }
    }
    return this.repository.transaction(async (tx) => {
      await this.repository.updateTariff(id, { amount, currency, status: "ACTIVE", source: "MANUAL", updatedByUserId: actor.id }, tx);
      if (row.amount !== amount || row.currency !== currency) {
        await this.repository.createRevision({
          tariffId: id,
          previousAmount: row.amount,
          newAmount: amount,
          previousCurrency: row.currency,
          newCurrency: currency,
          previousStatus: row.status,
          newStatus: "ACTIVE",
          reason: input.reason.trim() || "Edición de tarifa",
          source: "MANUAL",
          changedByUserId: actor.id,
          correlationId: meta.correlationId,
          payloadHash: hashPayload({ id, amount, currency }),
        }, tx);
      }
      await this.repository.createAuditLog({
        userId: actor.id,
        action: "QUOTA_TARIFF_UPDATE",
        entity: "QuotaTariff",
        entityId: String(id),
        oldValues: { amount: row.amount, currency: row.currency },
        newValues: { amount, currency },
        traceId: meta.correlationId,
        endpoint: meta.endpoint,
        httpMethod: meta.httpMethod,
      }, tx);
      return (await this.repository.findById(id, tx))!;
    });
  }

  public async retireSingleTariff(actor: TariffActor, id: number, reason: string, meta: TariffRequestMeta): Promise<TariffRecord> {
    this.assertWrite();
    const row = await this.repository.findById(id);
    if (!row) throw new QuotaTariffError("La tarifa no existe.", "NOT_FOUND", 404);
    if (row.membershipCategory === "EG" || row.status === "INERT") {
      throw new QuotaTariffError("Las tarifas EG son históricas inertes y no se retiran.", "EG_NOT_EDITABLE", 409);
    }
    if (row.year <= this.now().getFullYear()) {
      throw new QuotaTariffError(`La tarifa del ${row.year} no se retira: el año en curso y los pasados se conservan.`, "CONFLICT", 409);
    }
    const localQuotas = await this.repository.countQuotasByYearLocal(row.year);
    if (localQuotas > 0) {
      throw new QuotaTariffError(`La tarifa del ${row.year} tiene ${localQuotas} cuota(s) locales; no se retira.`, "IN_USE", 409);
    }
    return this.repository.transaction(async (tx) => {
      await this.repository.updateTariff(id, { status: "RETIRED", source: "MANUAL", updatedByUserId: actor.id }, tx);
      await this.repository.createRevision({
        tariffId: id,
        previousAmount: row.amount,
        newAmount: row.amount,
        previousCurrency: row.currency,
        newCurrency: row.currency,
        previousStatus: row.status,
        newStatus: "RETIRED",
        reason: reason.trim() || "Retiro de tarifa",
        source: "MANUAL",
        changedByUserId: actor.id,
        correlationId: meta.correlationId,
        payloadHash: hashPayload({ id, status: "RETIRED" }),
      }, tx);
      await this.repository.createAuditLog({
        userId: actor.id,
        action: "QUOTA_TARIFF_RETIRE",
        entity: "QuotaTariff",
        entityId: String(id),
        oldValues: { status: row.status },
        newValues: { status: "RETIRED", reason },
        traceId: meta.correlationId,
        endpoint: meta.endpoint,
        httpMethod: meta.httpMethod,
      }, tx);
      return (await this.repository.findById(id, tx))!;
    });
  }

  private async createVariant(
    tx: QuotaTransaction,
    actor: TariffActor,
    year: number,
    category: QuotaTariffCategory,
    variant: QuotaTariffVariant,
    amount: string,
    currency: TariffCurrency,
    reason: string,
    meta: TariffRequestMeta,
  ): Promise<void> {
    const row = await this.repository.createTariff({
      year,
      membershipCategory: category,
      variant,
      amount,
      currency,
      status: "ACTIVE",
      source: "MANUAL",
      createdByUserId: actor.id,
      updatedByUserId: actor.id,
    }, tx);
    await this.repository.createRevision({
      tariffId: row.id,
      previousAmount: null,
      newAmount: amount,
      previousCurrency: null,
      newCurrency: currency,
      previousStatus: null,
      newStatus: "ACTIVE",
      reason,
      source: "MANUAL",
      changedByUserId: actor.id,
      correlationId: meta.correlationId,
      payloadHash: hashPayload({ year, category, variant, amount, currency }),
    }, tx);
  }

  private async upsertVariant(
    tx: QuotaTransaction,
    actor: TariffActor,
    year: number,
    category: QuotaTariffCategory,
    variant: QuotaTariffVariant,
    amount: string,
    currency: TariffCurrency,
    reason: string,
    meta: TariffRequestMeta,
  ): Promise<void> {
    const rows = await this.repository.findByYear(year, tx);
    const existing = findRow(rows, category, variant);
    if (!existing) {
      await this.createVariant(tx, actor, year, category, variant, amount, currency, reason, meta);
      return;
    }
    const status: QuotaTariffStatus = "ACTIVE";
    const changed = existing.amount !== amount || existing.currency !== currency || existing.status !== status || existing.source !== "MANUAL";
    await this.repository.updateTariff(existing.id, { amount, currency, status, source: "MANUAL", updatedByUserId: actor.id }, tx);
    if (changed) {
      await this.repository.createRevision({
        tariffId: existing.id,
        previousAmount: existing.amount,
        newAmount: amount,
        previousCurrency: existing.currency,
        newCurrency: currency,
        previousStatus: existing.status,
        newStatus: status,
        reason,
        source: "MANUAL",
        changedByUserId: actor.id,
        correlationId: meta.correlationId,
        payloadHash: hashPayload({ year, category, variant, amount, currency }),
      }, tx);
    }
  }

  private async retireVariantIfPresent(
    tx: QuotaTransaction,
    actor: TariffActor,
    year: number,
    category: QuotaTariffCategory,
    variant: QuotaTariffVariant,
    reason: string,
    meta: TariffRequestMeta,
  ): Promise<void> {
    const rows = await this.repository.findByYear(year, tx);
    const existing = findRow(rows, category, variant);
    if (!existing || existing.status === "RETIRED") return;
    await this.repository.updateTariff(existing.id, { status: "RETIRED", source: "MANUAL", updatedByUserId: actor.id }, tx);
    await this.repository.createRevision({
      tariffId: existing.id,
      previousAmount: existing.amount,
      newAmount: existing.amount,
      previousCurrency: existing.currency,
      newCurrency: existing.currency,
      previousStatus: existing.status,
      newStatus: "RETIRED",
      reason: reason || "Colaborador retirado",
      source: "MANUAL",
      changedByUserId: actor.id,
      correlationId: meta.correlationId,
      payloadHash: hashPayload({ year, category, variant, status: "RETIRED" }),
    }, tx);
  }
}

function toAuditConfig(config: TariffYearConfig): Prisma.InputJsonValue {
  return {
    year: config.year,
    activo: config.activo,
    colaborador: config.colaborador,
    estudiante: config.estudiante,
    currency: config.currency,
    status: config.status,
    updatedAt: config.updatedAt,
  };
}
