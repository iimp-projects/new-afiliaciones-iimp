/**
 * SIE-ASSOCIATE-FULL-MIGRATION-V2-03 — Motor de planificación PREVIEW/APPLY/VERIFY.
 *
 * Lógica pura y determinista. No accede a Prisma ni a SIE; recibe el universo
 * institucional (ya sanitizado) y el estado local, y produce un manifiesto de
 * operaciones idempotente: para el mismo universo y el mismo estado local, el
 * plan es idéntico (operaciones ordenadas de forma estable).
 *
 * - PREVIEW: calcula operaciones sin persistir.
 * - APPLY: solo se autoriza con `assertCanApply` (entorno en whitelist + confirmación).
 * - VERIFY: reconcilia el estado local contra el universo.
 *
 * No almacena PII: solo códigos institucionales y hashes de identidad documental.
 */
import { createHash } from "node:crypto";
import {
  selectCurrentInstitutionalCode,
  selectPrincipalInstitutionalCode,
  type InstitutionalCodeRecord,
} from "@/modules/shared/Utils/institutionalCode";
import { mapSieDocumentType } from "../Mappers/SieAssociateListMapper";

export type UniverseAssociate = {
  documentType: string;
  documentNumber: string;
  code: string;
  tipo: string;
  tipoDescripcion: string | null;
  vigente: boolean;
  // Datos personales (solo en memoria para clasificar; nunca se persisten).
  nombres?: string | null;
  apellidoPaterno?: string | null;
  apellidoMaterno?: string | null;
};

export type LocalPerson = {
  id: number;
  documentType: string;
  documentNumber: string;
  associateCode: string | null;
  firstName: string;
  paternalLastName: string;
  maternalLastName: string | null;
};

export type LocalRecord = {
  id: number;
  externalCode: string;
  sourceDocumentType: string | null;
  documentNumber: string | null;
  sourceType: string;
  sourceDescription: string | null;
  personId: number | null;
  linkStatus: string;
  vigente: boolean | null;
};

export type LocalState = {
  persons: LocalPerson[];
  records: LocalRecord[];
  categories: { code: string; mappedAffiliateType: string | null }[];
};

export type OperationCategory =
  | "MATCH"
  | "INSERT_PERSON"
  | "INSERT_ASSOCIATE_CODE"
  | "LINK_EXISTING_PERSON"
  | "UPDATE_DOCUMENT_TYPE"
  | "UPDATE_INSTITUTIONAL_STATUS"
  | "BACKFILL_VIGENTE"
  | "UPDATE_PRINCIPAL_CODE"
  | "CLEAR_PRINCIPAL_CODE"
  | "PRESERVE_HISTORICAL_CODE"
  | "UPDATE_PERSONAL_DATA_SAFE"
  | "PRESERVE_LOCAL_DATA"
  | "MULTIPLE_CURRENT_CODES"
  | "IDENTITY_CONFLICT"
  | "LOCAL_ONLY_RECORD"
  | "REQUIRES_MANUAL_REVIEW";

export const OPERATION_CATEGORIES: OperationCategory[] = [
  "MATCH",
  "INSERT_PERSON",
  "INSERT_ASSOCIATE_CODE",
  "LINK_EXISTING_PERSON",
  "UPDATE_DOCUMENT_TYPE",
  "UPDATE_INSTITUTIONAL_STATUS",
  "BACKFILL_VIGENTE",
  "UPDATE_PRINCIPAL_CODE",
  "CLEAR_PRINCIPAL_CODE",
  "PRESERVE_HISTORICAL_CODE",
  "UPDATE_PERSONAL_DATA_SAFE",
  "PRESERVE_LOCAL_DATA",
  "MULTIPLE_CURRENT_CODES",
  "IDENTITY_CONFLICT",
  "LOCAL_ONLY_RECORD",
  "REQUIRES_MANUAL_REVIEW",
];

export type EntityKind = "PERSON" | "SIE_RECORD";

export type Operation = {
  id: string;
  category: OperationCategory;
  entity: EntityKind;
  code: string;
  docType: string;
  docHash: string;
  personId: number | null;
  reason: string;
  safe: boolean;
};

export type MigrationMode = "PREVIEW" | "APPLY" | "VERIFY";

export type MigrationPlan = {
  mode: MigrationMode;
  fingerprint: string;
  generatedAt: string;
  universeTotal: number;
  operations: Operation[];
  counts: Record<OperationCategory, number>;
  countsByEntity: Record<EntityKind, number>;
  projected: ProjectedReconciliation;
};

export type ProjectedReconciliation = {
  sieOfficialCodes: number;
  sieUniqueDocuments: number;
  localRecordsBefore: number;
  localRecordsProjected: number;
  officialCodesPresentBefore: number;
  officialCodesMissingBefore: number;
  officialCodesMissingAfter: number;
  identitiesConciliated: number;
  identitiesWithLinkExceptions: number;
  personsWithMultipleCodes: number;
  personsWithoutVigente: number;
  identityConflicts: number;
  localOnlySpecialRecords: number;
  multiCurrentIdentities: number;
};

const DOC_TYPE_TO_ENUM = mapSieDocumentType as (value: string) => string | null;

function sha(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function normalizeDocument(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/**
 * Normalización documental específica por tipo (V2-05). Para CE ("4") y pasaporte
 * ("7"), si el número es puramente numérico se quitan los ceros a la izquierda
 * (los formatos entre SIE y la base local difieren en el padding). Los valores
 * originales se conservan; esto se usa solo para la COMPARACIÓN de identidades.
 */
export function normalizeDocumentIdentity(documentType: string, documentNumber: string): string {
  const base = normalizeDocument(documentNumber);
  const ceOrPassport = documentType === "4" || documentType === "7" || documentType === "CE" || documentType === "PASSPORT";
  if (ceOrPassport && /^\d+$/.test(base)) {
    return base.replace(/^0+/, "") || "0";
  }
  return base;
}

function identityKey(documentType: string, documentNumber: string): string {
  return `${documentType}|${normalizeDocumentIdentity(documentType, documentNumber)}`;
}

function normalizeName(value: string | null | undefined): string {
  if (!value) return "";
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

function namesDiffer(api: UniverseAssociate, person: LocalPerson): boolean {
  if (api.nombres && person.firstName && normalizeName(api.nombres) !== normalizeName(person.firstName)) return true;
  if (api.apellidoPaterno && person.paternalLastName && normalizeName(api.apellidoPaterno) !== normalizeName(person.paternalLastName)) return true;
  if (api.apellidoMaterno && person.maternalLastName && normalizeName(api.apellidoMaterno) !== normalizeName(person.maternalLastName)) return true;
  return false;
}

export function universeFingerprint(universe: readonly UniverseAssociate[]): string {
  const lines = universe
    .map((r) => `${identityKey(r.documentType, r.documentNumber)}|${r.code}|${r.tipo}|${r.vigente ? "1" : "0"}`)
    .sort();
  return sha(lines.join("\n"));
}

function buildLocalMaps(local: LocalState) {
  const personByIdentity = new Map<string, LocalPerson[]>();
  for (const person of local.persons) {
    const key = identityKey(person.documentType, person.documentNumber);
    const list = personByIdentity.get(key) ?? [];
    list.push(person);
    personByIdentity.set(key, list);
  }
  const recordByCode = new Map<string, LocalRecord>();
  for (const record of local.records) {
    recordByCode.set(record.externalCode, record);
  }
  return { personByIdentity, recordByCode };
}

function emptyCounts(): Record<OperationCategory, number> {
  return Object.fromEntries(OPERATION_CATEGORIES.map((c) => [c, 0])) as Record<OperationCategory, number>;
}

/**
 * Planifica la migración de forma determinista. Devuelve operaciones ordenadas
 * por (category, code) y con ids estables derivados del código + categoría.
 */
export function planMigration(
  universe: readonly UniverseAssociate[],
  local: LocalState,
  mode: MigrationMode = "PREVIEW",
): MigrationPlan {
  const fingerprint = universeFingerprint(universe);
  const { personByIdentity, recordByCode } = buildLocalMaps(local);

  const identities = new Map<string, UniverseAssociate[]>();
  for (const r of universe) {
    const key = identityKey(r.documentType, r.documentNumber);
    const list = identities.get(key) ?? [];
    list.push(r);
    identities.set(key, list);
  }

  const operations: Operation[] = [];
  const counts = emptyCounts();

  const push = (op: Omit<Operation, "id">): void => {
    counts[op.category] += 1;
    operations.push({ ...op, id: `${op.category}:${op.code}` });
  };

  const apiCodes = new Set(universe.map((r) => r.code));

  // Clasificación de códigos del universo.
  for (const record of universe) {
    const idKey = identityKey(record.documentType, record.documentNumber);
    const docHash = sha(idKey);
    const enumType = DOC_TYPE_TO_ENUM(record.documentType);
    const group = identities.get(idKey) ?? [record];
    const vigenteCodes = group.filter((r) => r.vigente).map((r) => r.code);
    const multipleCurrent = vigenteCodes.length > 1;
    const isHighestVigente = multipleCurrent
      ? record.code === vigenteCodes.sort((a, b) => Number(b) - Number(a))[0]
      : record.vigente;

    if (multipleCurrent && record.vigente) {
      if (isHighestVigente) {
        push({ category: "MULTIPLE_CURRENT_CODES", entity: "SIE_RECORD", code: record.code, docType: record.documentType, docHash, personId: null, reason: "Código principal (mayor) entre múltiples Vigente=true; los demás se preservan.", safe: false });
      } else {
        push({ category: "PRESERVE_HISTORICAL_CODE", entity: "SIE_RECORD", code: record.code, docType: record.documentType, docHash, personId: null, reason: "Código Vigente=true redundante (fusión pendiente); se preserva sin eliminar.", safe: false });
      }
      continue;
    }

    if (!enumType) {
      push({ category: "REQUIRES_MANUAL_REVIEW", entity: "SIE_RECORD", code: record.code, docType: record.documentType, docHash, personId: null, reason: `Tipo documental ${record.documentType} sin equivalente local.`, safe: false });
      continue;
    }

    const candidates = personByIdentity.get(identityKey(enumType, record.documentNumber)) ?? [];
    const ambiguous = candidates.length > 1;
    const person = ambiguous ? null : (candidates[0] ?? null);
    const localRecord = recordByCode.get(record.code) ?? null;

    if (ambiguous) {
      push({ category: "IDENTITY_CONFLICT", entity: "SIE_RECORD", code: record.code, docType: record.documentType, docHash, personId: null, reason: "El documento resuelve a más de una persona local.", safe: false });
      continue;
    }

    if (!person) {
      // Sin persona local resuelta.
      if (!localRecord) {
        push({ category: "INSERT_PERSON", entity: "PERSON", code: record.code, docType: record.documentType, docHash, personId: null, reason: "Identidad sin persona local.", safe: true });
        push({ category: "INSERT_ASSOCIATE_CODE", entity: "SIE_RECORD", code: record.code, docType: record.documentType, docHash, personId: null, reason: "Código institucional nuevo; se crea vinculado a la persona nueva.", safe: true });
      } else if (localRecord.personId == null) {
        push({ category: "REQUIRES_MANUAL_REVIEW", entity: "SIE_RECORD", code: record.code, docType: record.documentType, docHash, personId: null, reason: "Registro sin persona y sin identidad local que lo respalde.", safe: false });
      } else {
        push({ category: "REQUIRES_MANUAL_REVIEW", entity: "SIE_RECORD", code: record.code, docType: record.documentType, docHash, personId: localRecord.personId, reason: "Código vinculado a persona, pero el documento no coincide por tipo.", safe: false });
      }
      continue;
    }

    // Persona local resuelta.
    if (!localRecord) {
      push({ category: "INSERT_ASSOCIATE_CODE", entity: "SIE_RECORD", code: record.code, docType: record.documentType, docHash, personId: person.id, reason: "Código institucional nuevo para persona existente (reincorporación).", safe: true });
      continue;
    }

    if (localRecord.personId == null) {
      push({ category: "LINK_EXISTING_PERSON", entity: "SIE_RECORD", code: record.code, docType: record.documentType, docHash, personId: person.id, reason: "Registro local sin persona; se vincula a la identidad resuelta.", safe: true });
      continue;
    }

    if (localRecord.personId !== person.id) {
      push({ category: "IDENTITY_CONFLICT", entity: "SIE_RECORD", code: record.code, docType: record.documentType, docHash, personId: localRecord.personId, reason: "El código está vinculado a una persona local distinta.", safe: false });
      continue;
    }

    if (localRecord.linkStatus === "CONFLICT") {
      push({ category: "IDENTITY_CONFLICT", entity: "SIE_RECORD", code: record.code, docType: record.documentType, docHash, personId: person.id, reason: "Registro local en CONFLICT.", safe: false });
      continue;
    }

    // Vinculado correctamente: evaluar deriva de documento/estado/vigencia
    // (entidad SIE_RECORD) y, de forma independiente, los datos personales
    // (entidad PERSON).
    let recordDrift = false;
    if (localRecord.sourceDocumentType !== record.documentType) {
      push({ category: "UPDATE_DOCUMENT_TYPE", entity: "SIE_RECORD", code: record.code, docType: record.documentType, docHash, personId: person.id, reason: `Tipo documental local ${localRecord.sourceDocumentType} distinto del institucional ${record.documentType}.`, safe: true });
      recordDrift = true;
    }
    if (localRecord.sourceType !== record.tipo) {
      push({ category: "UPDATE_INSTITUTIONAL_STATUS", entity: "SIE_RECORD", code: record.code, docType: record.documentType, docHash, personId: person.id, reason: `Estado API ${record.tipo} (${record.tipoDescripcion ?? ""}) distinto del local ${localRecord.sourceType}.`, safe: true });
      recordDrift = true;
    }
    if (localRecord.vigente == null) {
      push({ category: "BACKFILL_VIGENTE", entity: "SIE_RECORD", code: record.code, docType: record.documentType, docHash, personId: person.id, reason: `Vigencia de origen ausente; se fija a ${record.vigente}.`, safe: true });
      recordDrift = true;
    }
    if (!recordDrift) {
      push({ category: "MATCH", entity: "SIE_RECORD", code: record.code, docType: record.documentType, docHash, personId: person.id, reason: "Código institucional ya conciliado.", safe: true });
    }

    // Datos personales (independiente de la deriva del registro).
    const nameDiffers = namesDiffer(record, person);
    if (nameDiffers) {
      push({ category: "UPDATE_PERSONAL_DATA_SAFE", entity: "PERSON", code: record.code, docType: record.documentType, docHash, personId: person.id, reason: "Nombres difieren; candidato a actualización segura (no sobrescribir con null).", safe: false });
    } else {
      push({ category: "PRESERVE_LOCAL_DATA", entity: "PERSON", code: record.code, docType: record.documentType, docHash, personId: person.id, reason: "Datos personales locales conservados; sin cambio.", safe: true });
    }
  }

  // Registros locales sin par en la API.
  for (const record of local.records) {
    if (apiCodes.has(record.externalCode)) continue;
    push({ category: "LOCAL_ONLY_RECORD", entity: "SIE_RECORD", code: record.externalCode, docType: record.sourceDocumentType ?? "", docHash: sha(identityKey(record.sourceDocumentType ?? "", record.documentNumber ?? "")), personId: record.personId, reason: "Registro local sin correspondencia en la API; se preserva (no candidato a eliminación).", safe: false });
  }

  // Operaciones de código principal (por persona, sobre el estado proyectado).
  const principal = planPrincipalChanges(universe, local, recordByCode, personByIdentity, push);

  // Orden determinista por (categoría, código, entidad).
  operations.sort((a, b) => (a.category === b.category ? (a.code === b.code ? a.entity.localeCompare(b.entity) : a.code.localeCompare(b.code)) : a.category.localeCompare(b.category)));

  const countsByEntity: Record<EntityKind, number> = { PERSON: 0, SIE_RECORD: 0 };
  for (const op of operations) countsByEntity[op.entity] += 1;

  const localRecordsBefore = local.records.length;
  const officialPresentBefore = localRecordsBefore - counts.LOCAL_ONLY_RECORD;
  const officialCodesMissingBefore = Math.max(0, universe.length - officialPresentBefore);
  const officialCodesMissingAfter = Math.max(0, universe.length - officialPresentBefore - counts.INSERT_ASSOCIATE_CODE);
  const projected = {
    sieOfficialCodes: universe.length,
    sieUniqueDocuments: identities.size,
    localRecordsBefore,
    localRecordsProjected: localRecordsBefore + counts.INSERT_ASSOCIATE_CODE,
    officialCodesPresentBefore: officialPresentBefore,
    officialCodesMissingBefore,
    officialCodesMissingAfter,
    identitiesConciliated: principal.identitiesConciliated,
    identitiesWithLinkExceptions: principal.identitiesWithLinkExceptions,
    personsWithMultipleCodes: principal.personsWithMultipleCodes,
    personsWithoutVigente: principal.personsWithoutVigente,
    identityConflicts: counts.IDENTITY_CONFLICT + counts.REQUIRES_MANUAL_REVIEW,
    localOnlySpecialRecords: counts.LOCAL_ONLY_RECORD,
    multiCurrentIdentities: principal.multiCurrentIdentities,
  };

  return {
    mode,
    fingerprint,
    generatedAt: new Date().toISOString(),
    universeTotal: universe.length,
    operations,
    counts,
    countsByEntity,
    projected,
  };
}

type PrincipalSummary = {
  identitiesConciliated: number;
  identitiesWithLinkExceptions: number;
  personsWithMultipleCodes: number;
  personsWithoutVigente: number;
  multiCurrentIdentities: number;
};

function planPrincipalChanges(
  universe: readonly UniverseAssociate[],
  local: LocalState,
  recordByCode: Map<string, LocalRecord>,
  personByIdentity: Map<string, LocalPerson[]>,
  push: (op: Omit<Operation, "id">) => void,
): PrincipalSummary {
  const identities = new Map<string, UniverseAssociate[]>();
  for (const r of universe) {
    const key = identityKey(r.documentType, r.documentNumber);
    const list = identities.get(key) ?? [];
    list.push(r);
    identities.set(key, list);
  }

  const recordsByPerson = new Map<number, LocalRecord[]>();
  for (const record of local.records) {
    if (record.personId == null) continue;
    const list = recordsByPerson.get(record.personId) ?? [];
    list.push(record);
    recordsByPerson.set(record.personId, list);
  }

  let personsWithMultipleCodes = 0;
  let personsWithoutVigente = 0;
  let multiCurrentIdentities = 0;
  let identitiesWithLinkExceptions = 0;
  let identitiesConciliated = 0;

  for (const [key, group] of identities) {
    if (group.length > 1) personsWithMultipleCodes += 1;
    const vigenteCodes = group.filter((r) => r.vigente).map((r) => r.code);
    if (vigenteCodes.length > 1) multiCurrentIdentities += 1;

    // Proyectar registros con vigencia de origen (los nuevos se marcan según la API).
    const projectedRecords: InstitutionalCodeRecord[] = group.map((r) => {
      const existing = recordByCode.get(r.code);
      return {
        externalCode: r.code,
        linkStatus: existing?.linkStatus ?? "LINKED",
        sourceType: r.tipo,
        vigente: r.vigente,
      };
    });

    const enumType = DOC_TYPE_TO_ENUM(group[0].documentType);
    const persons = enumType ? (personByIdentity.get(identityKey(enumType, group[0].documentNumber)) ?? []) : [];
    const person = persons.length === 1 ? persons[0] : null;
    const docHash = sha(key);

    const projectedPrincipal = selectPrincipalInstitutionalCode(projectedRecords);
    if (projectedPrincipal === null) personsWithoutVigente += 1;

    // Principal efectivo actual: derivado con la selección legacy (sourceType) sobre
    // los registros locales de esa persona.
    const currentPrincipal = person
      ? selectCurrentInstitutionalCode((recordsByPerson.get(person.id) ?? []).map((r) => ({
          externalCode: r.externalCode,
          linkStatus: r.linkStatus,
          sourceType: r.sourceType,
        })))
      : null;

    if (person && projectedPrincipal !== currentPrincipal) {
      if (projectedPrincipal === null && currentPrincipal !== null) {
        push({ category: "CLEAR_PRINCIPAL_CODE", entity: "PERSON", code: currentPrincipal, docType: group[0].documentType, docHash, personId: person.id, reason: "Pierde su último código vigente; el principal efectivo pasa a null.", safe: true });
      } else if (projectedPrincipal !== null) {
        push({ category: "UPDATE_PRINCIPAL_CODE", entity: "PERSON", code: projectedPrincipal, docType: group[0].documentType, docHash, personId: person.id, reason: `El principal efectivo cambia de ${currentPrincipal ?? "null"} a ${projectedPrincipal}.`, safe: true });
      }
    }

    if (!person) identitiesWithLinkExceptions += 1;
    else identitiesConciliated += 1;
  }

  return { identitiesConciliated, identitiesWithLinkExceptions, personsWithMultipleCodes, personsWithoutVigente, multiCurrentIdentities };
}

export function isPlanStale(plan: MigrationPlan, currentFingerprint: string): boolean {
  return plan.fingerprint !== currentFingerprint;
}

export type ApplyAuthorization = {
  environment: string;
  authorizedEnvironments: readonly string[];
  confirm: boolean;
};

/**
 * Guardia anti-APPLY accidental. Solo permite APPLY con entorno en whitelist y
 * confirmación explícita; rechaza manifiestos desactualizados.
 */
export function assertCanApply(
  plan: MigrationPlan,
  currentFingerprint: string,
  authorization: ApplyAuthorization,
): void {
  if (plan.mode !== "APPLY") {
    throw new Error("APPLY_GUARD: el plan no está en modo APPLY.");
  }
  if (!authorization.authorizedEnvironments.includes(authorization.environment)) {
    throw new Error(`APPLY_GUARD: entorno no autorizado (${authorization.environment}).`);
  }
  if (!authorization.confirm) {
    throw new Error("APPLY_GUARD: se requiere confirmación explícita (confirm=true).");
  }
  if (isPlanStale(plan, currentFingerprint)) {
    throw new Error("APPLY_GUARD: manifiesto desactualizado respecto al universo actual.");
  }
}
