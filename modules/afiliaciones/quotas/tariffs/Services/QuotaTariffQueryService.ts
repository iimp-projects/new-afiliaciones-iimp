import type { QuotaTariffStatus } from "@prisma/client";
import type { IQuotaTariffRepository } from "../Repositories/Interfaces/IQuotaTariffRepository";
import {
  TARIFF_CATEGORY_LABELS,
  TARIFF_VARIANT_LABELS,
  type TariffListQuery,
  type TariffListResult,
  type TariffRecord,
  type TariffYearConfig,
  type TariffYearRow,
} from "../Models/QuotaTariff";
import { QuotaTariffError as TariffError } from "../Models/QuotaTariff";

function toRow(row: TariffRecord): TariffYearRow {
  return {
    id: row.id,
    category: row.membershipCategory,
    variant: row.variant,
    amount: row.amount,
    currency: row.currency,
    status: row.status,
    source: row.source,
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

export function buildTariffYearConfig(year: number, rows: readonly TariffRecord[]): TariffYearConfig {
  const find = (category: TariffRecord["membershipCategory"], variant: TariffRecord["variant"]) =>
    rows.find((row) => row.membershipCategory === category && row.variant === variant) ?? null;
  const activo = find("ACTIVO", "STANDARD");
  const colaborador = find("ACTIVO", "COLLABORATOR");
  const estudiante = find("ESTUDIANTE", "STUDENT");
  const operationalRows = rows.filter((row) => row.membershipCategory !== "EG");
  const statusRows = operationalRows.length > 0 ? operationalRows : rows;
  const status: TariffYearConfig["status"] = statusRows.every((row) => row.status === "RETIRED")
    ? "RETIRED"
    : statusRows.some((row) => row.status === "ACTIVE")
      ? "ACTIVE"
      : "MIXED";
  const updatedAt = rows.reduce<Date | null>((latest, row) => {
    const value = new Date(row.updatedAt);
    return latest == null || value > latest ? value : latest;
  }, null);
  return {
    year,
    activo: activo?.amount ?? null,
    colaborador: colaborador?.amount ?? null,
    estudiante: estudiante?.amount ?? null,
    currency: activo?.currency ?? colaborador?.currency ?? estudiante?.currency ?? rows[0]?.currency ?? "PEN",
    status,
    updatedAt: updatedAt?.toISOString() ?? null,
    rows: rows.map(toRow),
  };
}

function matchesSearch(row: TariffRecord, search: string): boolean {
  const normalized = search.trim().toLocaleLowerCase("es");
  if (!normalized) return true;
  return [
    String(row.year),
    row.currency,
    TARIFF_CATEGORY_LABELS[row.membershipCategory],
    TARIFF_VARIANT_LABELS[row.variant],
  ].some((value) => value.toLocaleLowerCase("es").includes(normalized));
}

export class QuotaTariffQueryService {
  public constructor(private readonly repository: IQuotaTariffRepository) {}

  public async list(query: TariffListQuery): Promise<TariffListResult> {
    const all = await this.repository.listAll();
    let filtered = all;
    if (query.year != null) filtered = filtered.filter((row) => row.year === query.year);
    if (query.status != null) filtered = filtered.filter((row) => row.status === query.status);
    if (query.currency) filtered = filtered.filter((row) => row.currency === query.currency);
    if (query.search) filtered = filtered.filter((row) => matchesSearch(row, query.search!));

    const byYear = new Map<number, TariffRecord[]>();
    for (const row of filtered) {
      const list = byYear.get(row.year) ?? [];
      list.push(row);
      byYear.set(row.year, list);
    }
    const years = [...byYear.keys()].sort((a, b) => b - a);
    const total = years.length;
    const totalPages = Math.max(1, Math.ceil(total / query.pageSize));
    const page = Math.min(Math.max(1, query.page), totalPages);
    const pageYears = years.slice((page - 1) * query.pageSize, page * query.pageSize);
    return {
      items: pageYears.map((year) => buildTariffYearConfig(year, byYear.get(year) ?? [])),
      meta: { page, pageSize: query.pageSize, total, totalPages },
    };
  }

  public async getYear(year: number): Promise<TariffYearConfig | null> {
    const rows = await this.repository.findByYear(year);
    if (rows.length === 0) return null;
    return buildTariffYearConfig(year, rows);
  }

  public async requireYear(year: number): Promise<TariffYearConfig> {
    const config = await this.getYear(year);
    if (!config) throw new TariffError(`No existe configuración de tarifas para el año ${year}.`, "NOT_FOUND", 404);
    return config;
  }

  public async getById(id: number): Promise<TariffRecord> {
    const row = await this.repository.findById(id);
    if (!row) throw new TariffError("La tarifa no existe.", "NOT_FOUND", 404);
    return row;
  }

  public async getHistoryByYear(year: number) {
    return this.repository.listRevisionsByYear(year);
  }

  public async getHistoryByTariff(id: number) {
    return this.repository.listRevisions(id);
  }

  public async listImportRuns(page: number, pageSize: number) {
    return this.repository.listImportRuns(page, pageSize);
  }

  public async getImportRun(id: number) {
    const run = await this.repository.findImportRun(id);
    if (!run) throw new TariffError("La corrida de importación no existe.", "NOT_FOUND", 404);
    return run;
  }
}

export function statusLabel(status: QuotaTariffStatus): string {
  if (status === "ACTIVE") return "Activa";
  if (status === "RETIRED") return "Retirada";
  return "Inerte";
}
