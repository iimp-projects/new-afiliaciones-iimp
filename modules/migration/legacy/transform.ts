/**
 * Transformación agregada legacy → DTO de destino (determinista).
 *
 * Consolida la lógica dispersa de fase1/2/3/parche en una sola función pura.
 * Las resoluciones de catálogos (geografía, universidad, especialidad, empresa,
 * responsables de área) se inyectan para que la transformación no dependa de
 * la BD y sea reproducible.
 */

import {
  buildDocumentReferences,
  determineStatuses,
  mapAffiliateType,
  mapDocumentType,
  mapGender,
  parseFullName,
  resolveApplicationCode,
  resolvePhones,
  resolveTrackingCode,
} from "./transformations";
import type {
  AffiliateType,
  ApplicationStatus,
  DocumentCategory,
  DocumentType,
  EndorsementStatus,
  Gender,
  LegacyFicha,
} from "./types";
import { buildLegacyDraftData, type LegacyDraftData } from "./draftData";

export interface CatalogResolver {
  resolveCountry(countryId: string | null): number | null;
  resolveDepartment(countryId: string | null, departmentId: string | null): number | null;
  resolveProvince(countryId: string | null, departmentId: string | null, provinceId: string | null): number | null;
  resolveDistrict(countryId: string | null, departmentId: string | null, provinceId: string | null, districtId: string | null): number | null;
  resolveUniversity(name: string | null): number | null;
  resolveSpecialty(name: string | null): number | null;
  resolveCompany(name: string | null): number | null;
  resolvePosition(name: string | null): number | null;
}

export interface TransformedContact {
  phoneType: "MOBILE" | "LANDLINE" | "WORK" | "OTHER";
  phoneNumber: string;
  email: string | null;
  isPrimary: boolean;
}

export interface TransformedPerson {
  documentType: DocumentType;
  documentNumber: string;
  firstName: string;
  paternalLastName: string;
  maternalLastName: string | null;
  gender: Gender;
  birthDate: Date | null;
  birthPlace: string | null;
  nationalityId: number | null;
}

export interface TransformedEndorsement {
  sponsorDocumentNumber: string;
  sponsorCode: string;
  sponsorFullName: string;
  sponsorFirstName: string;
  sponsorPaternalLastName: string;
  sponsorMaternalLastName: string;
  sponsorEmail: string;
  status: EndorsementStatus;
  transactionDate: Date | null;
}

export interface TransformedApplication {
  applicationCode: string;
  trackingCode: string;
  affiliateType: AffiliateType;
  documentType: DocumentType;
  documentNumber: string;
  email: string;
  phone: string;
  status: ApplicationStatus;
  currentStep: number;
  submittedAt: Date | null;
  createdAt: Date | null;
}

export interface TransformedDocument {
  fileName: string;
  category: DocumentCategory;
  /** Clave dentro del bucket: `${prefix}${fileName}` (configurable). */
  storageKey: string;
  fileUrl: string;
  mimeType: string;
}

/** Configuración de almacenamiento de documentos (resuelta por env, no hardcodeada). */
export interface DocumentStorage {
  baseUrl: string;
  prefix: string;
}

export function toStorageKey(storage: DocumentStorage, fileName: string): string {
  const prefix = storage.prefix.replace(/^\/+/, "").replace(/\/+$/, "");
  return prefix ? `${prefix}/${fileName}` : fileName;
}

export function toFileUrl(storage: DocumentStorage, fileName: string): string {
  const base = storage.baseUrl.replace(/\/+$/, "");
  const key = toStorageKey(storage, fileName);
  return base ? `${base}/${key}` : key;
}

export interface TransformedPayment {
  totalAmount: number;
  currency: "PEN" | "USD";
  status: "PAID" | "PENDING";
  paymentDate: Date | null;
  billing: { taxId: string; businessName: string; billingAddress: string | null; billingEmail: string | null } | null;
}

export interface TransformedFicha {
  person: TransformedPerson;
  contacts: TransformedContact[];
  address: { street: string; countryId: number | null; departmentId: number | null; provinceId: number | null; districtId: number | null } | null;
  application: TransformedApplication;
  academic: {
    universityId: number | null;
    otherInstitution: string | null;
    specialtyId: number | null;
    specialtyName: string | null;
    degreeTitle: string | null;
    professionalAssociation: string | null;
    licenseNumber: string | null;
    admissionYear: number | null;
    graduationYear: number | null;
    termOrSemester: string | null;
  };
  employment: {
    companyId: number | null;
    companyName: string | null;
    positionId: number | null;
    positionName: string | null;
    area: string | null;
    workPhone: string | null;
    workExtension: string | null;
    workEmail: string | null;
    workingAddress: string | null;
  } | null;
  endorsements: TransformedEndorsement[];
  payment: TransformedPayment | null;
  documents: TransformedDocument[];
  draftData: LegacyDraftData;
}

function parseDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function parseYear(value: string | null | undefined): number | null {
  if (!value) return null;
  const n = parseInt(String(value), 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** Ciclo STUDENT válido (7–10); null si no existe o está fuera de rango. */
function resolveStudentTermOrSemester(ciclo: string | null | undefined, isStudent: boolean): string | null {
  if (!isStudent || !ciclo) return null;
  const n = parseInt(String(ciclo).trim(), 10);
  if (!Number.isInteger(n) || n < 7 || n > 10) return null;
  return String(n);
}

function guessMime(fileName: string): string {
  const ext = fileName.split(".").pop()?.toLowerCase();
  return ext === "pdf" ? "application/pdf" : "image/jpeg";
}

export function transformFicha(
  ficha: LegacyFicha,
  resolvers: CatalogResolver,
  storage: DocumentStorage,
): TransformedFicha | null {
  return transformGroup([ficha], resolvers, storage);
}

/**
 * Transforma un GRUPO de fichas (mismo `nrodoc` + `modalidad`).
 *
 * La ficha canónica es la de mayor `fichnro` (regla fase3). La persona,
 * expediente, académico, empleo, avales y pago se derivan de la canónica; los
 * documentos se agregan desde TODAS las fichas del grupo para no perder
 * referencias históricas.
 */
export function transformGroup(
  fichas: LegacyFicha[],
  resolvers: CatalogResolver,
  storage: DocumentStorage,
): TransformedFicha | null {
  if (fichas.length === 0) return null;

  const sorted = [...fichas].sort((a, b) => a.fichnro - b.fichnro);
  const ficha = sorted[sorted.length - 1];
  const documentNumber = ficha.nrodoc ? String(ficha.nrodoc).trim() : "";
  if (!documentNumber) return null;

  const documentType = mapDocumentType(ficha.tipodoc);
  const affiliateType = mapAffiliateType(ficha.modalidad);
  const gender = mapGender(ficha.genero);
  const statuses = determineStatuses(ficha.estado);

  const countryId = resolvers.resolveCountry(ficha.pais);
  const departmentId = resolvers.resolveDepartment(ficha.pais, ficha.depa);
  const provinceId = resolvers.resolveProvince(ficha.pais, ficha.depa, ficha.prov);
  const districtId = resolvers.resolveDistrict(ficha.pais, ficha.depa, ficha.prov, ficha.dist);

  const phones = resolvePhones(ficha.celular, ficha.telefono);
  const email = ficha.correo ? String(ficha.correo).trim() : null;

  const contacts: TransformedContact[] = [];
  if (phones) {
    contacts.push({
      phoneType: phones.landline ? "MOBILE" : "MOBILE",
      phoneNumber: phones.mainPhone as string,
      email,
      isPrimary: true,
    });
    if (phones.landline) {
      contacts.push({ phoneType: "LANDLINE", phoneNumber: phones.landline, email: ficha.correo2 ? String(ficha.correo2).trim() : null, isPrimary: false });
    }
  } else if (email || ficha.correo2) {
    contacts.push({ phoneType: "OTHER", phoneNumber: "", email, isPrimary: true });
  }

  const street = ficha.direccion ? String(ficha.direccion).trim() : "";
  const address = street ? { street, countryId, departmentId, provinceId, districtId } : null;

  const uniText = ficha.nomuni ? String(ficha.nomuni).trim().toUpperCase() : null;
  const universityId = resolvers.resolveUniversity(uniText);
  const specialtyName = affiliateType === "STUDENT" ? ficha.espe2 : ficha.espe;

  const companyName = ficha.empresa ? String(ficha.empresa).trim() : null;
  const employment = companyName
    ? {
        companyId: resolvers.resolveCompany(companyName),
        companyName,
        positionId: ficha.cargo ? resolvers.resolvePosition(String(ficha.cargo).trim()) : null,
        positionName: ficha.cargo ? String(ficha.cargo).trim() : null,
        area: ficha.area ? String(ficha.area).trim() : null,
        workPhone: ficha.tlfemp ? String(ficha.tlfemp).trim() : null,
        workExtension: ficha.anexoemp ? String(ficha.anexoemp).trim() : null,
        workEmail: ficha.correoemp ? String(ficha.correoemp).trim() : null,
        workingAddress: ficha.direcemp ? String(ficha.direcemp).trim() : null,
      }
    : null;

  const endorsements: TransformedEndorsement[] = [];
  const hasAvalAprobado = ficha.intestaval1 === 1 || ficha.intestaval2 === 1;
  const sponsorStatus: EndorsementStatus = statuses.sponsorStatus;

  const avales = [
    { dni: ficha.dniaval1, code: ficha.codaval1, name: ficha.nombreaval1, email: ficha.correoaval1, txn: ficha.fectraaval1 },
    { dni: ficha.dniaval2, code: ficha.codaval2, name: ficha.nombreaval2, email: ficha.correoaval2, txn: ficha.fectraaval2 },
  ];
  for (const aval of avales) {
    const dni = aval.dni ? String(aval.dni).trim() : "";
    if (!dni) continue;
    const name = aval.name && String(aval.name).trim().length >= 2 ? String(aval.name).trim() : "Aval Por Definir";
    const parsed = parseFullName(name);
    const indStatus: EndorsementStatus = hasAvalAprobado || statuses.appStatus === "COMPLETED" ? "APPROVED" : sponsorStatus;
    endorsements.push({
      sponsorDocumentNumber: dni,
      sponsorCode: aval.code ? String(aval.code).trim() : "",
      sponsorFullName: `${parsed.paternal} ${parsed.maternal} ${parsed.first}`.replace(/\s+/g, " ").trim(),
      sponsorFirstName: parsed.first || "Aval",
      sponsorPaternalLastName: parsed.paternal || "Por Definir",
      sponsorMaternalLastName: parsed.maternal,
      sponsorEmail: aval.email ? String(aval.email).trim() : "",
      status: indStatus,
      transactionDate: parseDate(aval.txn),
    });
  }

  const totalAmount = ficha.montot ? Number(ficha.montot) : 0;
  const payment: TransformedPayment | null =
    totalAmount > 0
      ? {
          totalAmount,
          currency: (String(ficha.moneda ?? "").toLowerCase() === "dolares" ? "USD" : "PEN") as "PEN" | "USD",
          status: (statuses.appStatus === "COMPLETED" ? "PAID" : "PENDING") as "PAID" | "PENDING",
          paymentDate: parseDate(ficha.fechapago),
          billing: ficha.compruc
            ? {
                taxId: String(ficha.compruc).trim(),
                businessName: ficha.comprazon && String(ficha.comprazon).trim() ? String(ficha.comprazon).trim() : "Legacy",
                billingAddress: ficha.compdirec ? String(ficha.compdirec).trim() : null,
                billingEmail: ficha.compcorreo ? String(ficha.compcorreo).trim() : null,
              }
            : null,
        }
      : null;

  const documents: TransformedDocument[] = aggregateDocuments(sorted, storage);

  const hasAreaValidada = Number(ficha.val_asociados) === 1 || Number(ficha.val_logistica) === 1;
  let appStatus = statuses.appStatus;
  if (appStatus === "PENDING" && (hasAvalAprobado || hasAreaValidada)) appStatus = "UNDER_EVALUACION";

  const result: TransformedFicha = {
    person: {
      documentType,
      documentNumber,
      firstName: ficha.nombre && String(ficha.nombre).trim() ? String(ficha.nombre).trim() : "Sin Nombre",
      paternalLastName: ficha.apellido && String(ficha.apellido).trim() ? String(ficha.apellido).trim() : "Sin Apellido",
      maternalLastName: ficha.apellidom ? String(ficha.apellidom).trim() : null,
      gender,
      birthDate: parseDate(ficha.fechanac),
      birthPlace: ficha.lugarnac ? String(ficha.lugarnac).trim() : null,
      nationalityId: countryId,
    },
    contacts,
    address,
    application: {
      applicationCode: resolveApplicationCode(ficha.nroficha, ficha.fichnro),
      trackingCode: resolveTrackingCode(ficha.fichnro),
      affiliateType,
      documentType,
      documentNumber,
      email: email || "sin-correo@legacy.local",
      phone: phones ? (phones.mainPhone ?? "") : "",
      status: appStatus,
      currentStep: 5,
      submittedAt: parseDate(ficha.fechareg),
      createdAt: parseDate(ficha.fechareg),
    },
    academic: {
      universityId,
      otherInstitution: universityId ? null : uniText,
      specialtyId: resolvers.resolveSpecialty(specialtyName),
      specialtyName: specialtyName ? String(specialtyName).trim() : null,
      degreeTitle: ficha.titulo ? String(ficha.titulo).trim() : null,
      professionalAssociation: ficha.colegio ? String(ficha.colegio).trim() : null,
      licenseNumber: ficha.nrocolegio ? String(ficha.nrocolegio).trim() : null,
      admissionYear: parseYear(ficha.anioi),
      graduationYear: parseYear(ficha.anioe),
      termOrSemester: resolveStudentTermOrSemester(ficha.ciclo, affiliateType === "STUDENT"),
    },
    employment,
    endorsements,
    payment,
    documents,
  } as TransformedFicha;

  result.draftData = buildLegacyDraftData(result);
  return result;
}

/**
 * Agrega las referencias documentales de TODAS las fichas de un grupo (sin
 * perder archivos históricos), deduplicando por nombre de forma determinista
 * (primera aparición en orden de `fichnro`).
 */
export function aggregateDocuments(fichas: LegacyFicha[], storage: DocumentStorage): TransformedDocument[] {
  const seen = new Set<string>();
  const result: TransformedDocument[] = [];
  for (const ficha of fichas) {
    for (const ref of buildDocumentReferences(ficha)) {
      const key = ref.fileName.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({
        fileName: ref.fileName,
        category: ref.category,
        storageKey: toStorageKey(storage, ref.fileName),
        fileUrl: toFileUrl(storage, ref.fileName),
        mimeType: guessMime(ref.fileName),
      });
    }
  }
  return result;
}
