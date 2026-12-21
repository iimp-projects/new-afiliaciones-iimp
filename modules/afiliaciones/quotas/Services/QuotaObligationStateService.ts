/**
 * SIE-QUOTAS-LOCAL-SOURCE-CUTOVER-02
 *
 * Fuente de obligaciones para el voucher manual.
 *
 * Cuando QUOTA_READ_SOURCE=POSTGRES, la identificacion y consulta de
 * obligaciones se resuelve desde PostgreSQL (associate_quotas), reutilizando la
 * forma del contrato GET /asociados/estado para no duplicar reglas de seleccion,
 * moneda ni antiguedad. La emision del voucher institucional sigue siendo
 * responsabilidad del contrato SIE (createAssociate); esta clase no emite nada.
 */

import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { SieAssociateState, SieAssociateStateQuota } from "@/modules/afiliaciones/associates-integration/Models/AssociateIntegration";

type ObligationPerson = { personId: number; affiliateType?: string | null };

type LocalQuotaRow = {
  concept: "CUOTA" | "INSCRIPCION";
  quotaNumber: number | null;
  year: number;
  currency: string;
  amount: unknown;
  accountingStatus: string;
  membershipType: string;
  paidAt: Date | null;
  periodStart: Date | null;
  periodEnd: Date | null;
  receiptSerie: string | null;
  receiptNumber: string | null;
  voucherNumber: number | null;
  provider: string;
};

export type VoucherObligationSelection = { concepto: "CUOTA" | "INSCRIPCION"; anno: number };

const STATUS_PRIORITY: Record<string, number> = { EN_VOUCHER: 0, PENDIENTE: 1, FACTURADO: 2 };

export class QuotaObligationStateService {
  public constructor(private readonly db: PrismaClient = prisma) {}

  /**
   * Construye el estado de obligaciones desde PostgreSQL. Excluye cuarentena
   * (`isPresentInLastSuccessfulSync=false`) y colapsa a una línea por
   * concepto+año, coherente con el contrato de seleccion del voucher.
   */
  public async loadFromPostgres(person: ObligationPerson): Promise<SieAssociateState> {
    const rows = (await this.db.associateQuota.findMany({
      where: { personId: person.personId, isPresentInLastSuccessfulSync: true },
      orderBy: [{ year: "asc" }, { concept: "asc" }, { quotaNumber: "asc" }, { id: "asc" }],
      select: {
        concept: true,
        quotaNumber: true,
        year: true,
        currency: true,
        amount: true,
        accountingStatus: true,
        membershipType: true,
        paidAt: true,
        periodStart: true,
        periodEnd: true,
        receiptSerie: true,
        receiptNumber: true,
        voucherNumber: true,
        provider: true,
      },
    })) as LocalQuotaRow[];

    const selected = new Map<string, LocalQuotaRow>();
    for (const row of rows) {
      const key = `${row.concept}|${row.year}`;
      const current = selected.get(key);
      if (!current || preferRow(row, current)) selected.set(key, row);
    }

    const cuotas = [...selected.values()]
      .sort((left, right) => left.year - right.year || left.concept.localeCompare(right.concept))
      .map((row) => toSieQuota(row, person.affiliateType ?? null));

    return { status: true, cuotas };
  }

  /**
   * Indica si cada obligacion seleccionada existe respaldada por el contrato
   * institucional (provider distinto de AFILIACIONES). Las cuotas exclusivamente
   * locales no son emitibles por el voucher SIE.
   */
  public async allSieBacked(personId: number, selection: readonly VoucherObligationSelection[]): Promise<boolean> {
    for (const item of selection) {
      const count = await this.db.associateQuota.count({
        where: {
          personId,
          concept: item.concepto,
          year: item.anno,
          isPresentInLastSuccessfulSync: true,
          NOT: { provider: "AFILIACIONES" },
        },
      });
      if (count <= 0) return false;
    }
    return true;
  }
}

function preferRow(candidate: LocalQuotaRow, current: LocalQuotaRow): boolean {
  const candidatePriority = STATUS_PRIORITY[candidate.accountingStatus] ?? 3;
  const currentPriority = STATUS_PRIORITY[current.accountingStatus] ?? 3;
  if (candidatePriority !== currentPriority) return candidatePriority < currentPriority;
  const candidateSieBacked = candidate.provider !== "AFILIACIONES";
  const currentSieBacked = current.provider !== "AFILIACIONES";
  return candidateSieBacked && !currentSieBacked;
}

function toSieQuota(row: LocalQuotaRow, affiliateType: string | null): SieAssociateStateQuota {
  return {
    concepto: row.concept,
    numero: row.quotaNumber,
    monto: Number(row.amount),
    moneda: row.currency === "US$" ? "US$" : "S/",
    anno: row.year,
    tipo: toSieTipo(row.membershipType, affiliateType),
    estadoContable: row.accountingStatus === "FACTURADO" ? "Facturado" : row.accountingStatus === "EN_VOUCHER" ? "EnVoucher" : "Pendiente",
    fechaPago: isoDate(row.paidAt),
    fechaInicio: isoDate(row.periodStart),
    fechaFin: isoDate(row.periodEnd),
    docGSer: row.receiptSerie ?? "",
    docGNro: row.receiptNumber ?? "",
    voucher: row.voucherNumber ?? null,
    provider: row.provider,
  };
}

const TIPO_BY_VALUE: Record<string, SieAssociateStateQuota["tipo"]> = {
  A: "Activo",
  ACTIVO: "Activo",
  ACTIVE: "Activo",
  E: "Estudiante",
  ESTUDIANTE: "Estudiante",
  STUDENT: "Estudiante",
  V: "Vitalicio",
  VITALICIO: "Vitalicio",
  H: "Honorario",
  HONORARIO: "Honorario",
  T: "Adherente",
  ADHERENTE: "Adherente",
  F: "Fallecido",
  FALLECIDO: "Fallecido",
  R: "Renunciante",
  RENUNCIANTE: "Renunciante",
  X: "Separado",
  SEPARADO: "Separado",
  U: "Anulado",
  ANULADO: "Anulado",
};

function toSieTipo(membershipType: string, affiliateType: string | null): SieAssociateStateQuota["tipo"] {
  const fromQuota = TIPO_BY_VALUE[membershipType.trim().toUpperCase()];
  if (fromQuota) return fromQuota;
  const fromAffiliate = TIPO_BY_VALUE[(affiliateType ?? "").trim().toUpperCase()];
  return fromAffiliate ?? "Activo";
}

function isoDate(value: Date | null): string {
  return value ? value.toISOString().slice(0, 10) : "";
}

export const quotaObligationStateService = new QuotaObligationStateService();
