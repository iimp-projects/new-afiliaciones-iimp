/**
 * Escritor idempotente hacia el target (Prisma), SIN TRUNCATE.
 *
 * Unidad transaccional: 1 aplicación canónica (persona + contacto + dirección +
 * expediente + académico + empleo + avales + documentos + validaciones + pago).
 * Cada entidad usa una clave natural estable y una estrategia de idempotencia:
 *
 *   ENTITY         NATURAL KEY                         STRATEGY
 *   Person         (documentType, documentNumber)      upsert
 *   Contact        (personId)                          deleteMany + create
 *   Address        (personId)                          deleteMany + create
 *   Application    trackingCode (LEGACY-fichnro)       upsert
 *   Academic       (personId)                          deleteMany + create
 *   Employment     (personId)                          deleteMany + create
 *   Endorsement    (applicationId, sponsorPersonId)    deleteMany + create
 *   Document       (applicationId, fileName)           deleteMany + create
 *   Validation     (applicationId, departmentId)       deleteMany + create
 *   Payment        (applicationId)                     deleteMany + create (+ billing)
 *
 * Re-ejecutar produce el mismo estado (sin duplicados) y es reanudable porque no
 * depende de Date.now() ni de estado residual.
 */

import { PrismaClient, PaymentGateway, type Prisma } from "@prisma/client";
import type { TransformedFicha } from "../legacy/transform";
import { selectCurrentPersonSnapshot } from "./currentState";

export interface WriteResult {
  inserted: number;
  updated: number;
  failed: number;
}

export interface TargetWriter {
  writeFicha(transformed: TransformedFicha): Promise<WriteResult>;
  writePersonSnapshots(transformed: readonly TransformedFicha[]): Promise<WriteResult>;
  /** Pre-crea los avales (sponsors) en orden determinista para evitar races bajo concurrencia. */
  preCreateSponsors(snapshots: readonly TransformedFicha[]): Promise<void>;
}

export interface WriterCatalogs {
  addressTypeId: number | null;
  requiredDepartments: Array<{ id: number; code: string }>;
}

export class PrismaTargetWriter implements TargetWriter {
  private readonly sponsorIdByDni = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly catalogs: WriterCatalogs,
  ) {}

  async preCreateSponsors(snapshots: readonly TransformedFicha[]): Promise<void> {
    const lastWins = new Map<string, { firstName: string; paternalLastName: string; maternalLastName: string | null }>();
    for (const snapshot of snapshots) {
      for (const endorsement of snapshot.endorsements) {
        lastWins.set(endorsement.sponsorDocumentNumber, {
          firstName: endorsement.sponsorFirstName,
          paternalLastName: endorsement.sponsorPaternalLastName,
          maternalLastName: endorsement.sponsorMaternalLastName,
        });
      }
    }
    for (const [dni, data] of lastWins) {
      const sponsor = await this.prisma.person.upsert({
        where: { documentType_documentNumber: { documentType: "DNI", documentNumber: dni } },
        update: { firstName: data.firstName, paternalLastName: data.paternalLastName, maternalLastName: data.maternalLastName },
        create: { documentType: "DNI", documentNumber: dni, firstName: data.firstName, paternalLastName: data.paternalLastName, maternalLastName: data.maternalLastName },
      });
      this.sponsorIdByDni.set(dni, sponsor.id);
    }
  }

  async writeFicha(t: TransformedFicha): Promise<WriteResult> {
    return this.writeSnapshot(t, true);
  }

  /**
   * Persists every application snapshot, then persists Person-owned state once
   * from the deterministic current snapshot. Application-owned records stay
   * attached to their own historical application.
   */
  async writePersonSnapshots(snapshots: readonly TransformedFicha[]): Promise<WriteResult> {
    if (snapshots.length === 0) return { inserted: 0, updated: 0, failed: 0 };
    const current = selectCurrentPersonSnapshot(snapshots);
    const ordered = [...snapshots].sort((a, b) => a.application.trackingCode.localeCompare(b.application.trackingCode));
    const result: WriteResult = { inserted: 0, updated: 0, failed: 0 };
    for (const snapshot of ordered) {
      const applicationResult = await this.writeSnapshot(snapshot, false);
      result.inserted += applicationResult.inserted;
      result.updated += applicationResult.updated;
      result.failed += applicationResult.failed;
    }
    const currentResult = await this.writeSnapshot(current, true);
    // The current application was already persisted above; it is replayed only
    // to write Person-owned state exactly once.
    result.updated += currentResult.inserted + currentResult.updated;
    result.failed += currentResult.failed;
    return result;
  }

  private async writeSnapshot(t: TransformedFicha, writePersonChildren: boolean): Promise<WriteResult> {
    const result: WriteResult = { inserted: 0, updated: 0, failed: 0 };

    try {
      await this.prisma.$transaction(async (tx) => {
        // 1. Persona (upsert por clave natural)
        const person = await tx.person.upsert({
          where: { documentType_documentNumber: { documentType: t.person.documentType, documentNumber: t.person.documentNumber } },
          update: {
            firstName: t.person.firstName,
            paternalLastName: t.person.paternalLastName,
            maternalLastName: t.person.maternalLastName,
            gender: t.person.gender,
            birthDate: t.person.birthDate,
            birthPlace: t.person.birthPlace,
            nationalityId: t.person.nationalityId,
          },
          create: {
            documentType: t.person.documentType,
            documentNumber: t.person.documentNumber,
            firstName: t.person.firstName,
            paternalLastName: t.person.paternalLastName,
            maternalLastName: t.person.maternalLastName,
            gender: t.person.gender,
            birthDate: t.person.birthDate,
            birthPlace: t.person.birthPlace,
            nationalityId: t.person.nationalityId,
          },
        });

        // 2. Contactos (deleteMany + create)
        if (writePersonChildren) await tx.personContact.deleteMany({ where: { personId: person.id } });
        if (writePersonChildren && t.contacts.length > 0) {
          await tx.personContact.createMany({
            data: t.contacts.map((c) => ({
              personId: person.id,
              phoneType: c.phoneType,
              phoneNumber: c.phoneNumber,
              email: c.email,
              isPrimary: c.isPrimary,
            })),
          });
        }

        // 3. Dirección (deleteMany + create)
        if (writePersonChildren) await tx.address.deleteMany({ where: { personId: person.id } });
        if (writePersonChildren && t.address && this.catalogs.addressTypeId !== null) {
          await tx.address.create({
            data: {
              personId: person.id,
              addressTypeId: this.catalogs.addressTypeId,
              street: t.address.street,
              countryId: t.address.countryId,
              districtId: t.address.districtId,
            },
          });
        }

        // 4. Expediente (upsert por trackingCode)
        const applicationCode = await this.resolveUniqueApplicationCode(tx, t.application.applicationCode, t.application.trackingCode);
        const application = await tx.membershipApplication.upsert({
          where: { trackingCode: t.application.trackingCode },
          update: {
            applicationCode,
            email: t.application.email,
            phone: t.application.phone,
            status: t.application.status,
            documentType: t.application.documentType,
            documentNumber: t.application.documentNumber,
            affiliateType: t.application.affiliateType,
            currentStep: t.application.currentStep,
            personId: person.id,
            draftData: t.draftData as Prisma.InputJsonValue,
          },
          create: {
            applicationCode,
            trackingCode: t.application.trackingCode,
            email: t.application.email,
            phone: t.application.phone,
            status: t.application.status,
            documentType: t.application.documentType,
            documentNumber: t.application.documentNumber,
            affiliateType: t.application.affiliateType,
            currentStep: t.application.currentStep,
            personId: person.id,
            draftData: t.draftData as Prisma.InputJsonValue,
            submittedAt: t.application.submittedAt,
            createdAt: t.application.createdAt ?? new Date(0),
          },
        });

        // 5. Académico (deleteMany + create)
        if (writePersonChildren) await tx.academicInfo.deleteMany({ where: { personId: person.id } });
        if (writePersonChildren && (t.academic.degreeTitle || t.academic.universityId || t.academic.specialtyId || t.academic.professionalAssociation || t.academic.licenseNumber)) {
          await tx.academicInfo.create({
            data: {
              personId: person.id,
              studyLevel: "BACHELOR",
              universityId: t.academic.universityId,
              specialtyId: t.academic.specialtyId,
              degreeTitle: t.academic.degreeTitle,
              professionalAssociation: t.academic.professionalAssociation,
              licenseNumber: t.academic.licenseNumber,
              graduationYear: t.academic.graduationYear,
              termOrSemester: t.academic.termOrSemester,
            },
          });
        }

        // 6. Empleo (deleteMany + create)
        if (writePersonChildren) await tx.employmentInfo.deleteMany({ where: { personId: person.id } });
        if (writePersonChildren && t.employment) {
          await tx.employmentInfo.create({
            data: {
              personId: person.id,
              companyId: t.employment.companyId,
              positionId: t.employment.positionId,
              area: t.employment.area,
              workingAddress: t.employment.workingAddress,
              workPhone: t.employment.workPhone,
              workExtension: t.employment.workExtension,
              workEmail: t.employment.workEmail,
            },
          });
        }

        // 7. Avales (deleteMany + sponsor person upsert + approval create)
        await tx.membershipApproval.deleteMany({ where: { applicationId: application.id } });
        for (const endorsement of t.endorsements) {
          let sponsorPersonId = this.sponsorIdByDni.get(endorsement.sponsorDocumentNumber);
          if (sponsorPersonId === undefined) {
            const sponsorPerson = await tx.person.upsert({
              where: { documentType_documentNumber: { documentType: "DNI", documentNumber: endorsement.sponsorDocumentNumber } },
              update: {
                firstName: endorsement.sponsorFirstName,
                paternalLastName: endorsement.sponsorPaternalLastName,
                maternalLastName: endorsement.sponsorMaternalLastName,
              },
              create: {
                documentType: "DNI",
                documentNumber: endorsement.sponsorDocumentNumber,
                firstName: endorsement.sponsorFirstName,
                paternalLastName: endorsement.sponsorPaternalLastName,
                maternalLastName: endorsement.sponsorMaternalLastName,
              },
            });
            sponsorPersonId = sponsorPerson.id;
          }
          await tx.membershipApproval.create({
            data: {
              applicationId: application.id,
              sponsorPersonId,
              sponsorCode: endorsement.sponsorCode || null,
              status: endorsement.status,
              transactionDate: endorsement.transactionDate,
            },
          });
        }

        // 8. Documentos (deleteMany + create)
        await tx.applicationDocument.deleteMany({ where: { applicationId: application.id } });
        if (t.documents.length > 0) {
          await tx.applicationDocument.createMany({
            data: t.documents.map((d) => ({
              applicationId: application.id,
              category: d.category,
              fileUrl: d.fileUrl,
              fileName: d.fileName,
              mimeType: d.mimeType,
              sizeBytes: BigInt(0),
            })),
          });
        }

        // 9. Validaciones (deleteMany + create por departamento obligatorio)
        await tx.membershipValidation.deleteMany({ where: { applicationId: application.id } });
        if (this.catalogs.requiredDepartments.length > 0) {
          const validationStatus = this.deriveValidationStatus(t.application.status);
          await tx.membershipValidation.createMany({
            data: this.catalogs.requiredDepartments.map((dept) => ({
              applicationId: application.id,
              departmentId: dept.id,
              status: validationStatus,
            })),
          });
        }

        // 10. Pagos (deleteMany + create + billing)
        // Billings reference payments with ON DELETE RESTRICT, so billings for
        // this application's payments must be deleted before the payments.
        await tx.billing.deleteMany({ where: { payment: { applicationId: application.id } } });
        await tx.payment.deleteMany({ where: { applicationId: application.id } });
        if (t.payment) {
          await tx.payment.create({
            data: {
              applicationId: application.id,
              gateway: PaymentGateway.BANK_TRANSFER,
              totalAmount: t.payment.totalAmount,
              currency: t.payment.currency,
              status: t.payment.status,
              paymentDate: t.payment.paymentDate,
              billing: t.payment.billing
                ? {
                    create: {
                      taxId: t.payment.billing.taxId,
                      businessName: t.payment.billing.businessName,
                      billingAddress: t.payment.billing.billingAddress,
                      billingEmail: t.payment.billing.billingEmail,
                    },
                  }
                : undefined,
            },
          });
        }

        result.inserted += 1;
      });
      return result;
    } catch (error) {
      result.failed += 1;
      throw error;
    }
  }

  private deriveValidationStatus(status: TransformedFicha["application"]["status"]): "APPROVED" | "REJECTED" | "PENDING" {
    if (status === "COMPLETED") return "APPROVED";
    if (status === "REJECTED") return "REJECTED";
    return "PENDING";
  }

  /** Garantiza unicidad determinista de applicationCode. */
  private async resolveUniqueApplicationCode(
    tx: Prisma.TransactionClient,
    desired: string,
    trackingCode: string,
  ): Promise<string> {
    const existing = await tx.membershipApplication.findFirst({
      where: { applicationCode: desired, trackingCode: { not: trackingCode } },
      select: { applicationCode: true },
    });
    if (!existing) return desired;
    const fichnro = trackingCode.replace(/^LEGACY-/, "");
    return `${desired}-DUP-${fichnro}`;
  }
}
