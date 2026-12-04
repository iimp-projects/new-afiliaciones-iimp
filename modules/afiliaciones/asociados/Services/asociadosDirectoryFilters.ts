import { Gender, UserStatus } from "@prisma/client";
import { resolveMembershipEndPersonIds } from "./associateMembershipEnd";
import type { AssociateAdvancedFilters } from "./asociadosQuery";

/**
 * Contrato comun de filtros del directorio. Lo usan la action del listado y
 * las dos exportaciones (Excel y documentos) para que el conjunto exportado
 * sea exactamente el mismo que se ve en pantalla.
 */
export interface AssociateDirectoryQuery {
  gender?: string;
  country?: string;
  university?: string;
  company?: string;
  status?: string;
  from?: string;
  to?: string;
  estado?: string;
  inactivos?: string;
  pendiente?: string;
  finDesde?: string;
  finHasta?: string;
}

const GENDER_VALUES = new Set(Object.values(Gender));
const USER_STATUS_VALUES = new Set(Object.values(UserStatus));

function positiveInt(value?: string): number | undefined {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function dateBound(value: string | undefined, endOfDay: boolean, utc = false): Date | undefined {
  if (!value) return undefined;
  const date = new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}${utc ? "Z" : ""}`);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/** Filtros avanzados que no dependen de una consulta previa a la base. */
export function buildAssociateAdvancedFilters(params: AssociateDirectoryQuery): AssociateAdvancedFilters {
  return {
    gender: params.gender && GENDER_VALUES.has(params.gender as Gender) ? (params.gender as Gender) : undefined,
    countryId: positiveInt(params.country),
    universityId: positiveInt(params.university),
    companyId: positiveInt(params.company),
    accountStatus:
      params.status && USER_STATUS_VALUES.has(params.status as UserStatus)
        ? (params.status as UserStatus)
        : undefined,
    dateFrom: dateBound(params.from, false),
    dateTo: dateBound(params.to, true),
    institutionalStatus:
      params.estado === "ACTIVE" || params.estado === "INACTIVE"
        ? params.estado
        : "ALL",
    includeInactive: params.inactivos === "1",
    pendingQuota: params.pendiente === "si" ? true : params.pendiente === "no" ? false : undefined,
  };
}

/** Igual que buildAssociateAdvancedFilters, pero resuelve el rango de fin de membresia (requiere BD). */
export async function resolveAssociateAdvancedFilters(
  params: AssociateDirectoryQuery,
): Promise<AssociateAdvancedFilters> {
  const advanced = buildAssociateAdvancedFilters(params);
  const membershipEndPersonIds = await resolveMembershipEndPersonIds(
    dateBound(params.finDesde, false, true),
    dateBound(params.finHasta, true, true),
  );
  if (membershipEndPersonIds !== undefined) advanced.membershipEndPersonIds = membershipEndPersonIds;
  return advanced;
}

export interface ExportAsociadosQuery extends AssociateDirectoryQuery {
  q?: string;
  type?: string;
  sort?: string;
}

/**
 * Traduce los query params de las rutas de exportacion al contrato de
 * ExportAsociadosService. La busqueda y el tipo viajan aparte; el resto de
 * filtros viaja en `advanced`.
 */
export async function resolveExportAsociadosFilters(
  params: ExportAsociadosQuery,
): Promise<{ search?: string; membershipType?: string; sort?: string; advanced: AssociateAdvancedFilters }> {
  const advanced = await resolveAssociateAdvancedFilters(params);
  return {
    search: params.q?.trim() || undefined,
    membershipType: params.type?.trim() || undefined,
    sort: params.sort?.trim() || undefined,
    advanced,
  };
}
