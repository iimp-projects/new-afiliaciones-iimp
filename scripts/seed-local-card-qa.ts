import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";

/**
 * Fixture reproducible, estrictamente local, para probar el flujo de carnet.
 * Nunca usar fuera de una BD local de desarrollo. No invoca correo, pagos ni SIE.
 *
 * Uso (PowerShell):
 *   $env:NODE_ENV='development'; npx tsx scripts/seed-local-card-qa.ts
 *   $env:NODE_ENV='development'; npx tsx scripts/seed-local-card-qa.ts --cleanup
 */

const prisma = new PrismaClient();
const PREFIX = "QA-CARD-LOCAL";
const APPLICANT = {
  email: "qa-card-local@app.test",
  document: "99000001",
  applicationCode: "QA-CARD-LOCAL-APP-001",
  trackingCode: "QA-CARD-LOCAL-TRACK-001",
  password: "QaCardLocal!2026",
};
const SPONSORS = [
  { email: "qa-card-local-sponsor-1@app.test", document: "99000002", firstName: "Aval", paternalLastName: "QA Uno" },
  { email: "qa-card-local-sponsor-2@app.test", document: "99000003", firstName: "Aval", paternalLastName: "QA Dos" },
] as const;

function assertLocalDatabase(): void {
  const rawUrl = process.env.DATABASE_URL;
  if (process.env.NODE_ENV !== "development") {
    throw new Error("Bloqueado: este fixture solo se ejecuta con NODE_ENV=development.");
  }
  if (!rawUrl) throw new Error("Bloqueado: DATABASE_URL no está configurada.");

  const url = new URL(rawUrl);
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") {
    throw new Error("Bloqueado: DATABASE_URL debe usar PostgreSQL directo.");
  }
  const hostIsLocal = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
  if (!hostIsLocal) {
    throw new Error("Bloqueado: DATABASE_URL debe apuntar a PostgreSQL en localhost/127.0.0.1/::1.");
  }
}

async function verifyLocalConnection(): Promise<string> {
  assertLocalDatabase();
  const rows = await prisma.$queryRaw<Array<{ database: string }>>`SELECT current_database() AS database`;
  const database = rows[0]?.database ?? "";
  if (!database) throw new Error("Bloqueado: no se pudo identificar la base local conectada.");
  return database;
}

async function requireCatalogs() {
  const [role, addressType, degree, university, specialty, departments] = await Promise.all([
    prisma.role.findUnique({ where: { slug: "ASOCIADO_ACTIVO" } }),
    prisma.addressType.findFirst({ where: { isActive: true }, orderBy: { id: "asc" } }),
    prisma.academicDegree.findFirst({ where: { isActive: true }, orderBy: { id: "asc" } }),
    prisma.university.findFirst({ where: { isActive: true }, orderBy: { id: "asc" } }),
    prisma.specialty.findFirst({ where: { isActive: true }, orderBy: { id: "asc" } }),
    prisma.membershipDepartment.findMany({ where: { isActive: true, isRequired: true }, orderBy: { displayOrder: "asc" } }),
  ]);
  if (!role || !addressType || !degree || !university || !specialty || departments.length === 0) {
    throw new Error("Faltan catálogos requeridos. Ejecute el seed institucional antes de crear el fixture QA.");
  }
  return { role, addressType, degree, university, specialty, departments };
}

async function seed(): Promise<void> {
  await verifyLocalConnection();
  const catalogs = await requireCatalogs();
  const now = new Date();
  const completedAt = new Date(now.getTime() - 60_000);
  const passwordHash = await bcrypt.hash(APPLICANT.password, 12);

  const result = await prisma.$transaction(async (tx) => {
    const applicant = await tx.person.upsert({
      where: { documentType_documentNumber: { documentType: "DNI", documentNumber: APPLICANT.document } },
      update: {
        firstName: "Asociado", paternalLastName: "Integral", maternalLastName: "QA",
        gender: "PREFER_NOT_TO_SAY", birthDate: new Date("1990-01-15"), birthPlace: "Lima - QA",
      },
      create: {
        documentType: "DNI", documentNumber: APPLICANT.document,
        firstName: "Asociado", paternalLastName: "Integral", maternalLastName: "QA",
        gender: "PREFER_NOT_TO_SAY", birthDate: new Date("1990-01-15"), birthPlace: "Lima - QA",
      },
    });
    const user = await tx.user.upsert({
      where: { email: APPLICANT.email },
      update: { personId: applicant.id, roleId: catalogs.role.id, status: "ACTIVE", type: "AFFILIATE", emailVerified: now, mustChangePassword: false },
      create: { name: "Asociado Integral QA", email: APPLICANT.email, personId: applicant.id, roleId: catalogs.role.id, status: "ACTIVE", type: "AFFILIATE", emailVerified: now },
    });
    await tx.credential.deleteMany({ where: { userId: user.id, type: "PASSWORD" } });
    await tx.credential.create({ data: { userId: user.id, type: "PASSWORD", secret: passwordHash, isActive: true } });

    await tx.personContact.deleteMany({ where: { personId: applicant.id } });
    await tx.personContact.create({ data: { personId: applicant.id, phoneNumber: "999000001", email: APPLICANT.email, isPrimary: true } });
    await tx.address.deleteMany({ where: { personId: applicant.id } });
    await tx.address.create({ data: { personId: applicant.id, addressTypeId: catalogs.addressType.id, street: "Av. Prueba Local 123, Lima", isPrimary: true } });
    await tx.academicInfo.deleteMany({ where: { personId: applicant.id } });
    await tx.academicInfo.create({ data: { personId: applicant.id, studyLevel: catalogs.degree.studyLevel, degreeId: catalogs.degree.id, universityId: catalogs.university.id, specialtyId: catalogs.specialty.id, degreeTitle: "Título sintético QA", professionalAssociation: "Colegio profesional QA", licenseNumber: "QA-LOCAL-001", graduationYear: 2014 } });
    await tx.employmentInfo.deleteMany({ where: { personId: applicant.id } });
    await tx.employmentInfo.create({ data: { personId: applicant.id, area: "Pruebas de calidad", workingAddress: "Sede local QA", workPhone: "999000001", workEmail: APPLICANT.email } });

    const sponsors = [] as Array<{ id: number; documentNumber: string }>;
    for (const sponsor of SPONSORS) {
      const person = await tx.person.upsert({
        where: { documentType_documentNumber: { documentType: "DNI", documentNumber: sponsor.document } },
        update: { firstName: sponsor.firstName, paternalLastName: sponsor.paternalLastName, maternalLastName: "TEST" },
        create: { documentType: "DNI", documentNumber: sponsor.document, firstName: sponsor.firstName, paternalLastName: sponsor.paternalLastName, maternalLastName: "TEST" },
      });
      await tx.user.upsert({
        where: { email: sponsor.email },
        update: { personId: person.id, roleId: catalogs.role.id, status: "ACTIVE", type: "AFFILIATE", emailVerified: now },
        create: { email: sponsor.email, personId: person.id, roleId: catalogs.role.id, status: "ACTIVE", type: "AFFILIATE", emailVerified: now },
      });
      sponsors.push({ id: person.id, documentNumber: person.documentNumber });
    }

    const application = await tx.membershipApplication.upsert({
      where: { applicationCode: APPLICANT.applicationCode },
      update: { personId: applicant.id, email: APPLICANT.email, phone: "999000001", affiliateType: "ACTIVE", status: "COMPLETED", currentStep: 6, submittedAt: completedAt, verifiedAt: completedAt, draftData: { fixture: PREFIX, purpose: "Flujo integral de carnet", simulatedForQa: true } },
      create: { applicationCode: APPLICANT.applicationCode, trackingCode: APPLICANT.trackingCode, personId: applicant.id, documentType: "DNI", documentNumber: APPLICANT.document, email: APPLICANT.email, phone: "999000001", affiliateType: "ACTIVE", status: "COMPLETED", currentStep: 6, submittedAt: completedAt, verifiedAt: completedAt, draftData: { fixture: PREFIX, purpose: "Flujo integral de carnet", simulatedForQa: true } },
    });

    await tx.membershipApproval.deleteMany({ where: { applicationId: application.id } });
    await tx.membershipApproval.createMany({ data: sponsors.map((sponsor, index) => ({ applicationId: application.id, sponsorPersonId: sponsor.id, sponsorCode: `${PREFIX}-SPONSOR-${index + 1}`, status: "APPROVED", transactionDate: completedAt, resendHistory: [{ fixture: PREFIX, action: "REQUESTED", simulatedForQa: true }], chatMessages: [{ fixture: PREFIX, action: "APPROVED", simulatedForQa: true }] })) });

    for (const department of catalogs.departments) {
      const validation = await tx.membershipValidation.upsert({
        where: { applicationId_departmentId: { applicationId: application.id, departmentId: department.id } },
        update: { status: "APPROVED", validatedAt: completedAt, validatedById: user.id },
        create: { applicationId: application.id, departmentId: department.id, status: "APPROVED", validatedAt: completedAt, validatedById: user.id },
      });
      await tx.membershipValidationHistory.deleteMany({ where: { validationId: validation.id } });
      await tx.membershipValidationHistory.create({ data: { validationId: validation.id, userId: user.id, action: "APPROVED", comment: `${PREFIX}: validación aprobada simulada para QA (${department.code}).` } });
    }

    await tx.applicationDocument.deleteMany({ where: { applicationId: application.id } });
    await tx.applicationDocument.createMany({ data: ["CV", "RECOMMENDATION_LETTER", "SWORN_DECLARATION", "ID_DOCUMENT", "DEGREE_CERTIFICATE", "PAYMENT_VOUCHER"].map((category) => ({ applicationId: application.id, category: category as "CV", fileUrl: `/qa-fixtures/${PREFIX.toLowerCase()}-${category.toLowerCase()}.pdf`, fileName: `${PREFIX}-${category}.pdf`, mimeType: "application/pdf", sizeBytes: BigInt(1024), aiValidationStatus: "VALIDATED", validatedAt: completedAt, approvedById: user.id })) });
    await tx.payment.deleteMany({ where: { applicationId: application.id } });
    await tx.payment.create({ data: { applicationId: application.id, gateway: "MOCK", transactionId: `${PREFIX}-PAYMENT-001`, authorizationCode: "SIMULATED-QA", responseCode: "00", totalAmount: "0.00", registrationAmount: "0.00", membershipFeeAmount: "0.00", status: "PAID", paymentDate: completedAt, paymentMethod: "UNKNOWN", gatewayPayload: { fixture: PREFIX, simulatedForQa: true, noRealCharge: true } } });
    await tx.membershipHistory.deleteMany({ where: { applicationId: application.id } });
    await tx.membershipHistory.createMany({ data: [
      { applicationId: application.id, previousStatus: "DRAFT", newStatus: "PENDING", changedById: user.id, changeReason: `${PREFIX}: envío simulado para QA.` },
      { applicationId: application.id, previousStatus: "PENDING", newStatus: "UNDER_EVALUACION", changedById: user.id, changeReason: `${PREFIX}: evaluación institucional simulada para QA.` },
      { applicationId: application.id, previousStatus: "UNDER_EVALUACION", newStatus: "READY_FOR_PAYMENT", changedById: user.id, changeReason: `${PREFIX}: requisitos y avales aprobados simulados para QA.` },
      { applicationId: application.id, previousStatus: "READY_FOR_PAYMENT", newStatus: "COMPLETED", changedById: user.id, changeReason: `${PREFIX}: pago MOCK aprobado; finalización simulada para QA.` },
    ] });
    return { applicant, application, sponsors, requiredDepartments: catalogs.departments.map((item) => item.code) };
  });

  console.log(JSON.stringify({ fixture: PREFIX, email: APPLICANT.email, password: APPLICANT.password, personId: result.applicant.id, applicationCode: result.application.applicationCode, trackingCode: result.application.trackingCode, applicationStatus: "COMPLETED", sponsors: result.sponsors, approvedDepartments: result.requiredDepartments, cardEligibility: "eligible once the normal local issuance flow runs" }, null, 2));
}

async function cleanup(): Promise<void> {
  await verifyLocalConnection();
  await prisma.$transaction(async (tx) => {
    const application = await tx.membershipApplication.findUnique({ where: { applicationCode: APPLICANT.applicationCode }, select: { id: true } });
    if (application) await tx.membershipApplication.delete({ where: { id: application.id } });
    const persons = await tx.person.findMany({ where: { documentNumber: { in: [APPLICANT.document, ...SPONSORS.map((sponsor) => sponsor.document)] } }, select: { id: true } });
    await tx.associateCard.deleteMany({ where: { personId: { in: persons.map((person) => person.id) } } });
    await tx.user.deleteMany({ where: { email: { in: [APPLICANT.email, ...SPONSORS.map((sponsor) => sponsor.email)] } } });
    await tx.person.deleteMany({ where: { id: { in: persons.map((person) => person.id) } } });
  });
  console.log(`${PREFIX}: datos locales QA eliminados.`);
}

const isCleanup = process.argv.includes("--cleanup");
const isCheck = process.argv.includes("--check");
(isCheck ? verifyLocalConnection().then((database) => console.log(`${PREFIX}: conexión local verificada (${database}).`)) : isCleanup ? cleanup() : seed())
  .catch((error: unknown) => { console.error(error); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
