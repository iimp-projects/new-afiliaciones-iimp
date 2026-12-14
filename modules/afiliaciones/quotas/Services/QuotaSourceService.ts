/**
 * SIE-QUOTAS-LOCAL-SOURCE-CUTOVER-01
 *
 * Servicio de dominio centralizado para consultar cuotas desde PostgreSQL.
 *
 * Es la unica puerta recomendada para que los consumidores (directorio, ficha,
 * portal, historial, renovaciones, carnet, reportes y pagos) lean cuotas. No
 * contacta la API de cuotas SIE: la decision de enriquecer con SIE queda
 * aislada en `shouldFallbackToSie()`, que nunca es verdadera cuando la fuente
 * configurada es PostgreSQL.
 */

import type { AssociateQuotaRecord } from "../Models/QuotaModels";
import type { QuotaConcept } from "@prisma/client";
import type { IQuotaRepository } from "../Repositories/Interfaces/IQuotaRepository";
import { PrismaQuotaRepository } from "../Repositories/PrismaQuotaRepository";
import { getQuotaReadSource, isSieFallbackEnabled, type QuotaSource } from "../Config/QuotaSourceConfig";

export type QuotaSourceSummary = {
  concept: QuotaConcept;
  currency: string;
  accountingStatus: string;
  count: number;
  amount: string;
};

export type QuotaPendingTotals = {
  currency: string;
  amount: string;
  count: number;
};

export class QuotaSourceService {
  public constructor(
    private readonly repository: IQuotaRepository = new PrismaQuotaRepository(),
    private readonly source: QuotaSource = getQuotaReadSource(),
  ) {}

  /** Fuente de lectura efectiva. */
  public get readSource(): QuotaSource {
    return this.source;
  }

  /** Indica si un fallback de enriquecimiento hacia SIE esta permitido. */
  public shouldFallbackToSie(): boolean {
    return this.source === "SIE" && isSieFallbackEnabled();
  }

  /** Todas las cuotas locales de una persona, ordenadas por periodo. */
  public async listByPersonId(personId: number): Promise<AssociateQuotaRecord[]> {
    return this.repository.listByPersonId(personId);
  }

  /** Cuotas locales vigentes en la ultima sincronizacion exitosa. */
  public async listPresentByPersonId(personId: number): Promise<AssociateQuotaRecord[]> {
    const records = await this.repository.listByPersonId(personId);
    return records.filter((record) => record.isPresentInLastSuccessfulSync);
  }

  /** True cuando la persona tiene al menos una cuota local. */
  public async hasLocalQuotas(personId: number): Promise<boolean> {
    return (await this.listPresentByPersonId(personId)).length > 0;
  }

  /** Agrega por concepto, moneda y estado contable. */
  public async summarize(personId: number): Promise<QuotaSourceSummary[]> {
    const records = await this.listPresentByPersonId(personId);
    return summarizeQuotaRecords(records);
  }

  /**
   * Saldos pendientes por moneda, excluyendo cuotas futuras (`PENDIENTE` con
   * anio mayor al vigente) que no son deuda exigible.
   */
  public async pendingTotals(personId: number, currentYear: number): Promise<QuotaPendingTotals[]> {
    const records = await this.listPresentByPersonId(personId);
    return pendingTotals(records, currentYear);
  }
}

export function summarizeQuotaRecords(records: readonly AssociateQuotaRecord[]): QuotaSourceSummary[] {
  const groups = new Map<string, QuotaSourceSummary>();
  for (const record of records) {
    const key = `${record.concept}|${record.currency}|${record.accountingStatus}`;
    const current = groups.get(key) ?? {
      concept: record.concept,
      currency: record.currency,
      accountingStatus: record.accountingStatus,
      count: 0,
      amount: "0.00",
    };
    current.count += 1;
    current.amount = (Number(current.amount) + Number(record.amount)).toFixed(2);
    groups.set(key, current);
  }
  return [...groups.values()].sort(
    (left, right) =>
      left.concept.localeCompare(right.concept) ||
      left.currency.localeCompare(right.currency) ||
      left.accountingStatus.localeCompare(right.accountingStatus),
  );
}

export function pendingTotals(records: readonly AssociateQuotaRecord[], currentYear: number): QuotaPendingTotals[] {
  const byCurrency = new Map<string, QuotaPendingTotals>();
  for (const record of records) {
    if (record.accountingStatus !== "PENDIENTE") continue;
    if (record.year > currentYear) continue;
    const current = byCurrency.get(record.currency) ?? { currency: record.currency, amount: "0.00", count: 0 };
    current.count += 1;
    current.amount = (Number(current.amount) + Number(record.amount)).toFixed(2);
    byCurrency.set(record.currency, current);
  }
  return [...byCurrency.values()].sort((left, right) => left.currency.localeCompare(right.currency));
}

/** Instancia conveniente para consumidores que no necesitan inyeccion. */
export const quotaSourceService = new QuotaSourceService();
