/* eslint-disable @typescript-eslint/no-explicit-any -- structural query helpers shared by the directory listing and its export. */
import { ApplicationStatus, Gender, Prisma, QuotaAccountingStatus, QuotaConcept, QuotaFinancialState, SieLinkStatus, UserStatus } from "@prisma/client";
import { formatInstitutionalCodeNumber, selectCurrentInstitutionalCode } from "@/modules/shared/Utils/institutionalCode";

export type InstitutionalStatusFilter = "ALL" | "ACTIVE" | "INACTIVE";

export interface AssociateAdvancedFilters {
  gender?: Gender;
  countryId?: number;
  universityId?: number;
  companyId?: number;
  accountStatus?: UserStatus;
  dateFrom?: Date;
  dateTo?: Date;
  includeInactive?: boolean;
  institutionalStatus?: InstitutionalStatusFilter;
  /** true = con cuota pendiente; false = sin cuota pendiente; undefined = todas. */
  pendingQuota?: boolean;
  /** IDs de personas cuya última cuota termina en el rango pedido. */
  membershipEndPersonIds?: number[];
}

const VISIBLE_MEMBERSHIP_CODES = ["A", "E", "V", "H", "T"];
const NON_VIGENTE_MEMBERSHIP_CODES = ["X", "R", "U", "F"];
const ALL_MEMBERSHIP_CODES = [...VISIBLE_MEMBERSHIP_CODES, ...NON_VIGENTE_MEMBERSHIP_CODES];
const MEMBERSHIP_TYPE_TO_CODE: Record<string, string> = {
  ACTIVE: "A",
  STUDENT: "E",
  A: "A",
  E: "E",
  V: "V",
  H: "H",
  T: "T",
  X: "X",
  R: "R",
  U: "U",
  F: "F",
};

function dateRange(dateFrom?: Date, dateTo?: Date): Prisma.DateTimeFilter | undefined {
  if (!dateFrom && !dateTo) return undefined;
  return {
    ...(dateFrom ? { gte: dateFrom } : {}),
    ...(dateTo ? { lte: dateTo } : {}),
  };
}

/**
 * IDs de personas cuya ultima cuota (ya calculada por quien llama) termina
 * dentro del rango. Se mantiene puro para poder probarlo sin Prisma.
 */
export function filterMembershipEndPersonIds(
  groups: { personId: number | null; periodEnd: Date | null }[],
  from?: Date,
  to?: Date,
): number[] {
  const ids: number[] = [];
  for (const group of groups) {
    if (group.personId == null || group.periodEnd == null) continue;
    if (from && group.periodEnd < from) continue;
    if (to && group.periodEnd > to) continue;
    ids.push(group.personId);
  }
  return ids;
}

export function resolveInstitutionalCode(person: any): string | null {
  const current = selectCurrentInstitutionalCode(person?.sieAssociateRecords);
  if (current) return current;

  const application = Array.isArray(person?.applications)
    ? person.applications.find(
        (item: any) =>
          item?.status === "COMPLETED" &&
          item?.associateIntegration?.status === "SYNCED" &&
          item.associateIntegration.externalAssociateCode != null,
      )
    : null;
  return application ? formatInstitutionalCodeNumber(application.associateIntegration.externalAssociateCode) : null;
}

export function buildV2Where(search?: string, membershipType?: string, advanced?: AssociateAdvancedFilters): Prisma.MembershipApplicationWhereInput {
  const baseWhere: Prisma.MembershipApplicationWhereInput = {
    status: ApplicationStatus.COMPLETED,
    deletedAt: null,
  };
  const personFilters: Prisma.PersonWhereInput = {};
  if (advanced?.gender) personFilters.gender = advanced.gender;
  if (advanced?.countryId) personFilters.addresses = { some: { countryId: advanced.countryId } };
  if (advanced?.universityId) personFilters.academicInfos = { some: { universityId: advanced.universityId } };
  if (advanced?.companyId) personFilters.employmentInfos = { some: { companyId: advanced.companyId } };
  if (advanced?.accountStatus) personFilters.user = { status: advanced.accountStatus };
  if (advanced?.pendingQuota === true) {
    personFilters.quotas = { some: { concept: QuotaConcept.CUOTA, accountingStatus: QuotaAccountingStatus.PENDIENTE, financialStatus: { not: QuotaFinancialState.DESCONOCIDA }, NOT: { financialDataQuality: { path: ["saldoConsistente"], equals: false } } } };
  } else if (advanced?.pendingQuota === false) {
    personFilters.quotas = { none: { concept: QuotaConcept.CUOTA, accountingStatus: QuotaAccountingStatus.PENDIENTE, financialStatus: { not: QuotaFinancialState.DESCONOCIDA }, NOT: { financialDataQuality: { path: ["saldoConsistente"], equals: false } } } };
  }
  if (advanced?.membershipEndPersonIds) personFilters.id = { in: advanced.membershipEndPersonIds };
  if (Object.keys(personFilters).length > 0) baseWhere.person = personFilters;
  const range = dateRange(advanced?.dateFrom, advanced?.dateTo);
  if (range) baseWhere.updatedAt = range;
  if (search) {
    baseWhere.OR = buildV2SearchConditions(search);
  }
  if (membershipType && membershipType !== "ALL") {
    const code = MEMBERSHIP_TYPE_TO_CODE[membershipType];
    if (code === "A") baseWhere.affiliateType = "ACTIVE";
    else if (code === "E") baseWhere.affiliateType = "STUDENT";
    else baseWhere.id = { in: [] };
  }
  if (advanced?.institutionalStatus === "INACTIVE") baseWhere.id = { in: [] };
  return baseWhere;
}

export function buildHistoricalWhere(search?: string, membershipType?: string, advanced?: AssociateAdvancedFilters): Prisma.SieAssociateRecordWhereInput {
  const personFilters: Prisma.PersonWhereInput = {
    deletedAt: null,
    applications: { none: { status: ApplicationStatus.COMPLETED, deletedAt: null } },
  };
  if (advanced?.gender) personFilters.gender = advanced.gender;
  if (advanced?.countryId) personFilters.addresses = { some: { countryId: advanced.countryId } };
  if (advanced?.universityId) personFilters.academicInfos = { some: { universityId: advanced.universityId } };
  if (advanced?.companyId) personFilters.employmentInfos = { some: { companyId: advanced.companyId } };
  if (advanced?.accountStatus) personFilters.user = { status: advanced.accountStatus };
  if (advanced?.pendingQuota === true) {
    personFilters.quotas = { some: { concept: QuotaConcept.CUOTA, accountingStatus: QuotaAccountingStatus.PENDIENTE, financialStatus: { not: QuotaFinancialState.DESCONOCIDA }, NOT: { financialDataQuality: { path: ["saldoConsistente"], equals: false } } } };
  } else if (advanced?.pendingQuota === false) {
    personFilters.quotas = { none: { concept: QuotaConcept.CUOTA, accountingStatus: QuotaAccountingStatus.PENDIENTE, financialStatus: { not: QuotaFinancialState.DESCONOCIDA }, NOT: { financialDataQuality: { path: ["saldoConsistente"], equals: false } } } };
  }
  if (advanced?.membershipEndPersonIds) personFilters.id = { in: advanced.membershipEndPersonIds };
  const where: Prisma.SieAssociateRecordWhereInput = {
    provider: "SIE",
    linkStatus: SieLinkStatus.LINKED,
    person: personFilters,
  };
  const range = dateRange(advanced?.dateFrom, advanced?.dateTo);
  if (range) where.updatedAt = range;
  if (search) {
    // La búsqueda debe poder coincidir con el código institucional O con
    // cualquier campo de la persona; nunca combinarse con AND.
    where.OR = buildHistoricalSearchConditions(search);
  }
  if (membershipType && membershipType !== "ALL") {
    const code = MEMBERSHIP_TYPE_TO_CODE[membershipType];
    if (code) where.category = { code };
  } else {
    const institutionalStatus = advanced?.institutionalStatus ?? "ALL";
    where.category = {
      code: {
        in:
          institutionalStatus === "ACTIVE"
            ? VISIBLE_MEMBERSHIP_CODES
            : institutionalStatus === "INACTIVE"
              ? NON_VIGENTE_MEMBERSHIP_CODES
              : ALL_MEMBERSHIP_CODES,
      },
    };
  }
  return where;
}

export type AssociateSearchKind = "EMAIL" | "DIGITS" | "TEXT";

/**
 * Clasifica el termino de busqueda para no unir relaciones innecesarias.
 * Los codigos institucionales y documentos se buscan tal cual: nunca se
 * recortan los ceros a la izquierda.
 */
export function classifyAssociateSearch(search: string): {
  value: string;
  kind: AssociateSearchKind;
  numeric: number | null;
} {
  const value = search.trim();
  const numeric = /^\d{1,10}$/.test(value) ? Number(value) : null;
  if (value.includes("@")) return { value, kind: "EMAIL", numeric: null };
  if (numeric !== null) return { value, kind: "DIGITS", numeric };
  return { value, kind: "TEXT", numeric: null };
}

function buildV2SearchConditions(search: string): Prisma.MembershipApplicationWhereInput[] {
  const { value, kind, numeric } = classifyAssociateSearch(search);
  if (!value) return [];

  if (kind === "EMAIL") {
    return [
      { email: { contains: value, mode: "insensitive" } },
      { person: { contacts: { some: { email: { contains: value, mode: "insensitive" } } } } },
      { person: { user: { email: { contains: value, mode: "insensitive" } } } },
    ];
  }

  if (kind === "DIGITS") {
    const conditions: Prisma.MembershipApplicationWhereInput[] = [
      { documentNumber: { contains: value } },
      { person: { documentNumber: { contains: value } } },
      { person: { associateCode: { contains: value, mode: "insensitive" } } },
      {
        person: {
          sieAssociateRecords: {
            some: { linkStatus: SieLinkStatus.LINKED, externalCode: { contains: value } },
          },
        },
      },
    ];
    if (numeric !== null) conditions.push({ associateIntegration: { externalAssociateCode: numeric } });
    return conditions;
  }

  return [
    { email: { contains: value, mode: "insensitive" } },
    { documentNumber: { contains: value } },
    { person: { documentNumber: { contains: value } } },
    { person: { firstName: { contains: value, mode: "insensitive" } } },
    { person: { paternalLastName: { contains: value, mode: "insensitive" } } },
    { person: { maternalLastName: { contains: value, mode: "insensitive" } } },
    { person: { associateCode: { contains: value, mode: "insensitive" } } },
    {
      person: {
        sieAssociateRecords: {
          some: { linkStatus: SieLinkStatus.LINKED, externalCode: { contains: value } },
        },
      },
    },
  ];
}

function buildHistoricalSearchConditions(search: string): Prisma.SieAssociateRecordWhereInput[] {
  const { value, kind } = classifyAssociateSearch(search);
  if (!value) return [];

  if (kind === "EMAIL") {
    return [
      { person: { contacts: { some: { email: { contains: value, mode: "insensitive" } } } } },
      { person: { user: { email: { contains: value, mode: "insensitive" } } } },
    ];
  }

  if (kind === "DIGITS") {
    return [
      { externalCode: { contains: value } },
      { person: { documentNumber: { contains: value } } },
      { person: { associateCode: { contains: value, mode: "insensitive" } } },
    ];
  }

  return [
    { externalCode: { contains: value } },
    { person: { documentNumber: { contains: value } } },
    { person: { firstName: { contains: value, mode: "insensitive" } } },
    { person: { paternalLastName: { contains: value, mode: "insensitive" } } },
    { person: { maternalLastName: { contains: value, mode: "insensitive" } } },
    { person: { associateCode: { contains: value, mode: "insensitive" } } },
  ];
}

/**
 * Un LINKED por persona como maximo. El sync de codigos ya evita vincular dos
 * codigos a la misma persona; esto es una defensa por si existen datos legacy.
 * Se conserva la primera aparicion (el findMany viene ordenado por updatedAt).
 */
export function dedupeByPersonId<T extends { personId: number | null }>(entries: readonly T[]): T[] {
  const seen = new Set<number>();
  return entries.filter((entry) => {
    if (entry.personId === null) return true;
    if (seen.has(entry.personId)) return false;
    seen.add(entry.personId);
    return true;
  });
}

/** Paginacion en memoria del listado combinado; mantiene el contrato actual. */
export function paginateAssociateEntries<T>(
  entries: readonly T[],
  page: number,
  pageSize: number,
): { total: number; page: number; pageSize: number; entries: T[] } {
  const safePage = Number.isInteger(page) && page > 0 ? page : 1;
  const safePageSize = Number.isInteger(pageSize) && pageSize > 0 ? pageSize : 8;
  const skip = (safePage - 1) * safePageSize;
  return {
    total: entries.length,
    page: safePage,
    pageSize: safePageSize,
    entries: entries.slice(skip, skip + safePageSize),
  };
}

export interface FirstQuotaDateInput {
  periodStart?: Date | string | null;
  paidAt?: Date | string | null;
  year?: number | null;
}

function toSafeDate(value?: Date | string | null): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Fecha de la primera cuota de membresia a partir del minimo agregado por
 * persona. Prioriza el inicio del periodo; si no existe usa la fecha de pago
 * y, como ultimo recurso, el 1 de enero del año.
 */
export function resolveFirstQuotaDate(input?: FirstQuotaDateInput | null): Date | null {
  if (!input) return null;
  const start = toSafeDate(input.periodStart);
  if (start) return start;
  const paid = toSafeDate(input.paidAt);
  if (paid) return paid;
  return typeof input.year === "number" && Number.isFinite(input.year)
    ? new Date(Date.UTC(input.year, 0, 1))
    : null;
}

export interface FirstQuotaOrderable {
  firstQuotaDate: Date | null;
  updatedAt: Date;
}

/**
 * Ordena por la fecha de la primera cuota (mas reciente primero por defecto).
 * Quienes no tienen fecha de primera cuota quedan al final; el empate se
 * resuelve por la ultima actualizacion.
 */
export function compareByFirstQuotaDate(
  left: FirstQuotaOrderable,
  right: FirstQuotaOrderable,
  direction: "asc" | "desc" = "desc",
): number {
  const leftTime = left.firstQuotaDate?.getTime() ?? null;
  const rightTime = right.firstQuotaDate?.getTime() ?? null;
  if (leftTime !== null && rightTime === null) return -1;
  if (leftTime === null && rightTime !== null) return 1;
  if (leftTime !== null && rightTime !== null && leftTime !== rightTime) {
    return direction === "desc" ? rightTime - leftTime : leftTime - rightTime;
  }
  const leftUpdated = left.updatedAt.getTime();
  const rightUpdated = right.updatedAt.getTime();
  if (leftUpdated === rightUpdated) return 0;
  return direction === "desc" ? rightUpdated - leftUpdated : leftUpdated - rightUpdated;
}
