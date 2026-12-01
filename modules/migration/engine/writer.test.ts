import { describe, expect, it } from "vitest";

import { PrismaTargetWriter, type WriterCatalogs } from "./writer";
import type { TransformedFicha } from "../legacy/transform";

function makeTx() {
  const calls: string[] = [];
  const captured: Record<string, unknown> = {};
  const record = (name: string, fn: () => unknown) => {
    calls.push(name);
    return fn();
  };
  const capture = (name: string) => (args: unknown) => {
    calls.push(name);
    captured[name] = args;
    return { id: 1 };
  };
  const tx = {
    person: {
      upsert: () => record("person.upsert", () => ({ id: 1 })),
    },
    personContact: {
      deleteMany: () => record("personContact.deleteMany", () => ({ count: 0 })),
      createMany: capture("personContact.createMany"),
    },
    address: {
      deleteMany: () => record("address.deleteMany", () => ({ count: 0 })),
      create: () => record("address.create", () => ({ id: 1 })),
    },
    membershipApplication: {
      upsert: () => record("membershipApplication.upsert", () => ({ id: 100 })),
      findFirst: () => record("membershipApplication.findFirst", () => null),
    },
    academicInfo: {
      deleteMany: () => record("academicInfo.deleteMany", () => ({ count: 0 })),
      create: capture("academicInfo.create"),
    },
    employmentInfo: {
      deleteMany: () => record("employmentInfo.deleteMany", () => ({ count: 0 })),
      create: capture("employmentInfo.create"),
    },
    membershipApproval: {
      deleteMany: () => record("membershipApproval.deleteMany", () => ({ count: 0 })),
      create: () => record("membershipApproval.create", () => ({ id: 1 })),
    },
    applicationDocument: {
      deleteMany: () => record("applicationDocument.deleteMany", () => ({ count: 0 })),
      createMany: () => record("applicationDocument.createMany", () => ({ count: 1 })),
    },
    membershipValidation: {
      deleteMany: () => record("membershipValidation.deleteMany", () => ({ count: 0 })),
      createMany: () => record("membershipValidation.createMany", () => ({ count: 1 })),
    },
    payment: {
      deleteMany: () => record("payment.deleteMany", () => ({ count: 0 })),
      create: () => record("payment.create", () => ({ id: 1 })),
    },
    billing: {
      deleteMany: () => record("billing.deleteMany", () => ({ count: 0 })),
    },
  };
  return { tx, calls, captured };
}

function makePrisma(tx: unknown) {
  return {
    $transaction: async (fn: (t: unknown) => Promise<void>) => {
      await fn(tx);
    },
  } as never;
}

const catalogs: WriterCatalogs = {
  addressTypeId: 5,
  requiredDepartments: [{ id: 1, code: "ASOCIADOS" }, { id: 2, code: "LOGISTICA" }],
};

function fullFicha(): TransformedFicha {
  return {
    person: { documentType: "DNI", documentNumber: "12345678", firstName: "Juan", paternalLastName: "Perez", maternalLastName: "Gomez", gender: "MALE", birthDate: null, birthPlace: null, nationalityId: 1 },
    contacts: [{ phoneType: "MOBILE", phoneNumber: "999123456", email: "a@b.c", isPrimary: true }],
    address: { street: "Av 1", countryId: 1, departmentId: 2, provinceId: 3, districtId: 4 },
    application: { applicationCode: "F-1", trackingCode: "LEGACY-1", affiliateType: "ACTIVE", documentType: "DNI", documentNumber: "12345678", email: "a@b.c", phone: "999123456", status: "COMPLETED", currentStep: 5, submittedAt: null, createdAt: null },
    academic: { universityId: 1, otherInstitution: null, specialtyId: 1, specialtyName: "Minas", degreeTitle: "Ingeniero", professionalAssociation: null, licenseNumber: null, admissionYear: null, graduationYear: 2010, termOrSemester: null },
    employment: { companyId: 1, companyName: "X", positionId: null, positionName: "Ingeniero", area: null, workPhone: null, workExtension: null, workEmail: null, workingAddress: null },
    endorsements: [{ sponsorDocumentNumber: "11111111", sponsorCode: "001", sponsorFullName: "Lopez Ana", sponsorFirstName: "Ana", sponsorPaternalLastName: "Lopez", sponsorMaternalLastName: "", sponsorEmail: "aval@x.c", status: "APPROVED", transactionDate: null }],
    payment: { totalAmount: 100, currency: "PEN", status: "PAID", paymentDate: null, billing: { taxId: "20123456789", businessName: "Empresa", billingAddress: null, billingEmail: null } },
    documents: [{ fileName: "a.pdf", category: "OTHER", storageKey: "prefix/a.pdf", fileUrl: "https://b/prefix/a.pdf", mimeType: "application/pdf" }],
    draftData: {
      membershipType: "ACTIVE",
      personalInformation: { documentType: "DNI", documentNumber: "12345678", names: "Juan", fatherLastName: "Perez", motherLastName: "", birthDate: null, gender: "MALE", phone: "999123456", primaryEmail: "a@b.c", secondaryEmail: null, countryId: 1, departmentId: 2, provinceId: 3, districtId: 4, address: "Av 1", identityVerified: false },
      academicStudies: [{ institutionId: 1, otherInstitution: null, degreeTitle: "Ingeniero", specialty: "Minas", specialtyId: 1, professionalAssociation: null, registrationNumber: null, admissionYear: null, graduationYear: 2010, termOrSemester: null }],
      employmentInformation: { isUnemployed: false, companyId: 1, companyName: "X", positionId: null, positionName: "Ingeniero", area: null, workPhone: null, workExtension: null, workEmail: null, workingAddress: null },
      endorsements: { declarationAccepted: true, declarationDocumentId: null, firstEndorsement: null, secondEndorsement: null },
    },
  };
}

describe("PrismaTargetWriter idempotencia", () => {
  it("usa upsert para persona y expediente (no create) y deleteMany antes de create para hijos", async () => {
    const { tx, calls } = makeTx();
    const writer = new PrismaTargetWriter(makePrisma(tx), catalogs);
    await writer.writeFicha(fullFicha());

    expect(calls).toContain("person.upsert");
    expect(calls).toContain("membershipApplication.upsert");
    expect(calls.indexOf("personContact.deleteMany")).toBeLessThan(calls.indexOf("personContact.createMany"));
    expect(calls.indexOf("address.deleteMany")).toBeLessThan(calls.indexOf("address.create"));
    expect(calls.indexOf("membershipApproval.deleteMany")).toBeLessThan(calls.indexOf("membershipApproval.create"));
    expect(calls.indexOf("applicationDocument.deleteMany")).toBeLessThan(calls.indexOf("applicationDocument.createMany"));
    expect(calls.indexOf("payment.deleteMany")).toBeLessThan(calls.indexOf("payment.create"));
  });

  it("re-ejecutar produce las mismas operaciones (segunda corrida sin duplicar)", async () => {
    const { tx: tx1, calls: calls1 } = makeTx();
    const { tx: tx2, calls: calls2 } = makeTx();
    const writer1 = new PrismaTargetWriter(makePrisma(tx1), catalogs);
    const writer2 = new PrismaTargetWriter(makePrisma(tx2), catalogs);
    await writer1.writeFicha(fullFicha());
    await writer2.writeFicha(fullFicha());
    expect(calls1).toEqual(calls2);
  });

  it("marca failed si el transaction lanza", async () => {
    const prisma = {
      $transaction: async () => {
        throw new Error("constraint violation");
      },
    } as never;
    const writer = new PrismaTargetWriter(prisma, catalogs);
    await expect(writer.writeFicha(fullFicha())).rejects.toThrow("constraint violation");
  });

  it("R20 E2E: los campos mapeables llegan hasta Prisma", async () => {
    const { tx, captured } = makeTx();
    const writer = new PrismaTargetWriter(makePrisma(tx), catalogs);
    await writer.writeFicha({
      ...fullFicha(),
      academic: { ...fullFicha().academic, professionalAssociation: "CIP", licenseNumber: "12345", termOrSemester: "9" },
      employment: { ...fullFicha().employment!, positionId: 40, workExtension: "101" },
    });

    const academicData = (captured["academicInfo.create"] as { data: Record<string, unknown> }).data;
    const employmentData = (captured["employmentInfo.create"] as { data: Record<string, unknown> }).data;

    expect(academicData.professionalAssociation).toBe("CIP");
    expect(academicData.licenseNumber).toBe("12345");
    expect(academicData.termOrSemester).toBe("9");
    expect(employmentData.positionId).toBe(40);
    expect(employmentData.workExtension).toBe("101");
  });

  it("TWO_MODALITIES_SAME_DOCUMENT_CREATES_ONE_PERSON (person upsert idempotente)", async () => {
    const { tx, calls } = makeTx();
    const writer = new PrismaTargetWriter(makePrisma(tx), catalogs);
    // Misma persona (DNI), dos aplicaciones distintas (ACTIVE + STUDENT).
    await writer.writeFicha(fullFicha());
    await writer.writeFicha({ ...fullFicha(), application: { ...fullFicha().application, trackingCode: "LEGACY-2", affiliateType: "STUDENT" } });

    const upserts = calls.filter((c) => c === "person.upsert").length;
    expect(upserts).toBeGreaterThanOrEqual(2);
    expect(calls).not.toContain("person.create");
  });

  it("R31 selecciona el snapshot más reciente y escribe hijos Person una sola vez", async () => {
    const { tx, calls, captured } = makeTx();
    const writer = new PrismaTargetWriter(makePrisma(tx), catalogs);
    const active = fullFicha();
    const student = {
      ...fullFicha(),
      contacts: [{ phoneType: "MOBILE" as const, phoneNumber: "999999999", email: "student@example.com", isPrimary: true }],
      application: { ...fullFicha().application, trackingCode: "LEGACY-2", affiliateType: "STUDENT" as const, createdAt: new Date("2021-01-01") },
    };
    await writer.writePersonSnapshots([student, { ...active, application: { ...active.application, createdAt: new Date("2020-01-01") } }]);

    expect(calls.filter((call) => call === "personContact.deleteMany")).toHaveLength(1);
    expect(calls.filter((call) => call === "academicInfo.deleteMany")).toHaveLength(1);
    expect((captured["personContact.createMany"] as { data: Array<{ phoneNumber: string }> }).data[0].phoneNumber).toBe("999999999");
    expect((captured["academicInfo.create"] as { data: { personId: number } }).data.personId).toBe(1);
  });

  it("R31 produce el mismo current state con orden normal, inverso y shuffle", async () => {
    const active = { ...fullFicha(), application: { ...fullFicha().application, trackingCode: "LEGACY-1", createdAt: new Date("2020-01-01") } };
    const student = { ...fullFicha(), contacts: [{ phoneType: "MOBILE" as const, phoneNumber: "999999999", email: "student@example.com", isPrimary: true }], application: { ...fullFicha().application, trackingCode: "LEGACY-2", affiliateType: "STUDENT" as const, createdAt: new Date("2021-01-01") } };
    const states: unknown[] = [];
    for (const order of [[active, student], [student, active], [student, active]]) {
      const { tx, captured } = makeTx();
      await new PrismaTargetWriter(makePrisma(tx), catalogs).writePersonSnapshots(order);
      states.push(captured["personContact.createMany"]);
    }
    expect(states[0]).toEqual(states[1]);
    expect(states[1]).toEqual(states[2]);
  });
});

