/**
 * R11 — Construcción del `draftData` de un expediente histórico legacy.
 *
 * Produce la estructura mínima compatible con los lectores actuales de
 * `membership_applications.draftData` (consulta, restore, perfil de asociado,
 * expedientes, notificaciones, persistencia académica). NO inventa valores que
 * legacy no posee: los campos históricamente inexistentes quedan null/undefined
 * según el contrato real del modelo.
 */

import type { TransformedFicha } from "./transform";

export type LegacyDraftData = {
  membershipType: "ACTIVE" | "STUDENT";
  personalInformation: {
    documentType: string;
    documentNumber: string;
    names: string;
    fatherLastName: string;
    motherLastName: string;
    birthDate: string | null;
    gender: string;
    phone: string;
    primaryEmail: string;
    secondaryEmail: string | null;
    countryId: number | null;
    departmentId: number | null;
    provinceId: number | null;
    districtId: number | null;
    address: string;
    identityVerified: boolean;
  };
  academicStudies: Array<{
    institutionId: number | null;
    otherInstitution: string | null;
    degreeTitle: string | null;
    specialty: string | null;
    specialtyId: number | null;
    professionalAssociation: string | null;
    registrationNumber: string | null;
    admissionYear: number | null;
    graduationYear: number | null;
    termOrSemester: string | null;
  }>;
  employmentInformation: {
    isUnemployed: boolean;
    companyId: number | null;
    companyName: string | null;
    positionId: number | null;
    positionName: string | null;
    area: string | null;
    workPhone: string | null;
    workExtension: string | null;
    workEmail: string | null;
    workingAddress: string | null;
  };
  endorsements: {
    declarationAccepted: boolean;
    declarationDocumentId: string | null;
    firstEndorsement: LegacyDraftEndorsement | null;
    secondEndorsement: LegacyDraftEndorsement | null;
  };
};

export type LegacyDraftEndorsement = {
  sponsorDocumentNumber: string;
  sponsorCode: string | null;
  sponsorFullName: string | null;
  sponsorEmail: string | null;
};

export function buildLegacyDraftData(t: TransformedFicha): LegacyDraftData {
  const primaryContact = t.contacts[0];
  const secondaryContact = t.contacts.find((c) => !c.isPrimary);

  const academic = t.academic;
  const endorsements = t.endorsements;

  return {
    membershipType: t.application.affiliateType,
    personalInformation: {
      documentType: t.person.documentType,
      documentNumber: t.person.documentNumber,
      names: t.person.firstName,
      fatherLastName: t.person.paternalLastName,
      motherLastName: t.person.maternalLastName ?? "",
      birthDate: t.person.birthDate ? t.person.birthDate.toISOString().split("T")[0] : null,
      gender: t.person.gender,
      phone: primaryContact?.phoneNumber ?? t.application.phone ?? "",
      primaryEmail: t.application.email,
      secondaryEmail: secondaryContact?.email ?? null,
      countryId: t.address?.countryId ?? null,
      departmentId: t.address?.departmentId ?? null,
      provinceId: t.address?.provinceId ?? null,
      districtId: t.address?.districtId ?? null,
      address: t.address?.street ?? "",
      identityVerified: false,
    },
    academicStudies: [
      {
        institutionId: academic.universityId,
        otherInstitution: academic.otherInstitution,
        degreeTitle: academic.degreeTitle,
        specialty: academic.specialtyName,
        specialtyId: academic.specialtyId,
        professionalAssociation: academic.professionalAssociation,
        registrationNumber: academic.licenseNumber,
        admissionYear: academic.admissionYear,
        graduationYear: academic.graduationYear,
        termOrSemester: academic.termOrSemester,
      },
    ],
    employmentInformation: {
      isUnemployed: !t.employment,
      companyId: t.employment?.companyId ?? null,
      companyName: t.employment?.companyName ?? null,
      positionId: t.employment?.positionId ?? null,
      positionName: t.employment?.positionName ?? null,
      area: t.employment?.area ?? null,
      workPhone: t.employment?.workPhone ?? null,
      workExtension: t.employment?.workExtension ?? null,
      workEmail: t.employment?.workEmail ?? null,
      workingAddress: t.employment?.workingAddress ?? null,
    },
    endorsements: {
      declarationAccepted: true,
      declarationDocumentId: null,
      firstEndorsement: toDraftEndorsement(endorsements[0]),
      secondEndorsement: toDraftEndorsement(endorsements[1]),
    },
  };
}

function toDraftEndorsement(e: TransformedFicha["endorsements"][number] | undefined): LegacyDraftEndorsement | null {
  if (!e) return null;
  return {
    sponsorDocumentNumber: e.sponsorDocumentNumber,
    sponsorCode: e.sponsorCode || null,
    sponsorFullName: e.sponsorFullName || null,
    sponsorEmail: e.sponsorEmail || null,
  };
}
