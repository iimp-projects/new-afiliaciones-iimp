import { describe, expect, it } from "vitest";
import {
  classifyInstitutionalAssociate,
  normalizeDocumentForMatch,
  type InstitutionalMassSyncExistingRecord,
  type InstitutionalMassSyncInput,
  type InstitutionalMassSyncPerson,
} from "../Services/InstitutionalAssociateMassSyncService";
import { isValidInstitutionalCode, selectCurrentInstitutionalCode } from "@/modules/shared/Utils/institutionalCode";

const person: InstitutionalMassSyncPerson = {
  id: 7,
  documentType: "DNI",
  documentNumber: "00123456",
  associateCode: null,
};

const record = {
  documentType: "1",
  documentNumber: "00123456",
  externalCode: "01234",
  sourceType: "A",
  sourceDescription: "Activo",
};

function existing(overrides: Partial<InstitutionalMassSyncExistingRecord> = {}): InstitutionalMassSyncExistingRecord {
  return {
    id: 1,
    externalCode: "01234",
    personId: 7,
    linkStatus: "LINKED",
    sourceType: "A",
    sourceDescription: "Activo",
    categoryId: 1,
    ...overrides,
  };
}

function input(overrides: Partial<InstitutionalMassSyncInput> = {}): InstitutionalMassSyncInput {
  return {
    record,
    person,
    ambiguousPerson: false,
    unsupportedDocument: false,
    existingByCode: null,
    personRecords: [],
    apiGroupSize: 1,
    duplicateCode: false,
    maxCodesPerPersonForAuto: 10,
    ...overrides,
  };
}

describe("normalizeDocumentForMatch", () => {
  it("preserva ceros a la izquierda y normaliza separadores", () => {
    expect(normalizeDocumentForMatch(" 00123456 ")).toBe("00123456");
    expect(normalizeDocumentForMatch("00-123 456")).toBe("00123456");
    expect(normalizeDocumentForMatch("ab-123")).toBe("AB123");
  });
});

describe("isValidInstitutionalCode", () => {
  it("acepta solo 5 dÃ­gitos y excluye el especial", () => {
    expect(isValidInstitutionalCode("00001")).toBe(true);
    expect(isValidInstitutionalCode("12614")).toBe(true);
    expect(isValidInstitutionalCode("99990004")).toBe(false);
    expect(isValidInstitutionalCode("1234")).toBe(false);
    expect(isValidInstitutionalCode("A-00001")).toBe(false);
  });
});

describe("selectCurrentInstitutionalCode", () => {
  it("devuelve el Ãºnico cÃ³digo vÃ¡lido aunque sea histÃ³rico", () => {
    expect(selectCurrentInstitutionalCode([{ externalCode: "00452", linkStatus: "LINKED", sourceType: "X" }])).toBe("00452");
  });

  it("elige el Ãºnico cÃ³digo vigente entre varios histÃ³ricos", () => {
    expect(selectCurrentInstitutionalCode([
      { externalCode: "00452", linkStatus: "LINKED", category: { code: "A" } },
      { externalCode: "01000", linkStatus: "LINKED", category: { code: "X" } },
    ])).toBe("00452");
  });

  it("no elige arbitrariamente cuando hay varios vigentes", () => {
    expect(selectCurrentInstitutionalCode([
      { externalCode: "00452", linkStatus: "LINKED", category: { code: "A" } },
      { externalCode: "01000", linkStatus: "LINKED", category: { code: "E" } },
    ])).toBeNull();
  });

  it("ignora cÃ³digos especiales", () => {
    expect(selectCurrentInstitutionalCode([{ externalCode: "99990004", linkStatus: "LINKED", sourceType: "A" }])).toBeNull();
  });
});

describe("classifyInstitutionalAssociate", () => {
  it("MATCHED cuando el cÃ³digo y la persona coinciden", () => {
    expect(classifyInstitutionalAssociate(input({ existingByCode: existing() }))).toMatchObject({
      kind: "MATCHED",
      safeToApply: false,
      personId: 7,
    });
  });

  it("STATUS_DIFFERENCE no modifica el estado", () => {
    expect(classifyInstitutionalAssociate(input({ existingByCode: existing({ sourceType: "X" }) }))).toMatchObject({
      kind: "STATUS_DIFFERENCE",
      safeToApply: false,
    });
  });

  it("MISSING_CODE es seguro cuando no hay registros ni cÃ³digo interno", () => {
    expect(classifyInstitutionalAssociate(input())).toMatchObject({
      kind: "MISSING_CODE",
      safeToApply: true,
    });
  });

  it("INTERNAL_CODE_PRESENT es seguro y no sobrescribe el interno", () => {
    expect(classifyInstitutionalAssociate(input({
      person: { ...person, associateCode: "A-01001" },
    }))).toMatchObject({
      kind: "INTERNAL_CODE_PRESENT",
      safeToApply: true,
    });
  });

  it("MISSING_ASSOCIATE_RECORD preserva mÃºltiples cÃ³digos", () => {
    expect(classifyInstitutionalAssociate(input({
      apiGroupSize: 2,
      personRecords: [existing({ externalCode: "01000", sourceType: "X" })],
    }))).toMatchObject({
      kind: "MISSING_ASSOCIATE_RECORD",
      safeToApply: true,
    });
  });

  it("LINK_UNLINKED_RECORD es seguro", () => {
    expect(classifyInstitutionalAssociate(input({
      existingByCode: existing({ personId: null, linkStatus: "UNLINKED" }),
    }))).toMatchObject({
      kind: "LINK_UNLINKED_RECORD",
      safeToApply: true,
    });
  });

  it("PERSON_NOT_FOUND queda pendiente", () => {
    expect(classifyInstitutionalAssociate(input({ person: null }))).toMatchObject({
      kind: "PERSON_NOT_FOUND",
      safeToApply: false,
    });
  });

  it("AMBIGUOUS_DOCUMENT queda pendiente", () => {
    expect(classifyInstitutionalAssociate(input({ ambiguousPerson: true }))).toMatchObject({
      kind: "AMBIGUOUS_DOCUMENT",
      safeToApply: false,
    });
  });

  it("UNSUPPORTED_DOCUMENT queda pendiente", () => {
    expect(classifyInstitutionalAssociate(input({ person: null, unsupportedDocument: true }))).toMatchObject({
      kind: "UNSUPPORTED_DOCUMENT",
      safeToApply: false,
    });
  });

  it("IDENTITY_CONFLICT bloquea cÃ³digo de otra persona", () => {
    expect(classifyInstitutionalAssociate(input({
      existingByCode: existing({ personId: 99 }),
    }))).toMatchObject({
      kind: "IDENTITY_CONFLICT",
      safeToApply: false,
    });
  });

  it("MULTIPLE_CODES bloquea grupos anÃ³malos", () => {
    expect(classifyInstitutionalAssociate(input({ apiGroupSize: 299 }))).toMatchObject({
      kind: "MULTIPLE_CODES",
      safeToApply: false,
    });
  });

  it("SPECIAL_CODE bloquea el dummy", () => {
    expect(classifyInstitutionalAssociate(input({
      record: { ...record, externalCode: "99990004" },
    }))).toMatchObject({
      kind: "SPECIAL_CODE",
      safeToApply: false,
    });
  });

  it("DUPLICATE_CODE bloquea duplicados de la API", () => {
    expect(classifyInstitutionalAssociate(input({ duplicateCode: true }))).toMatchObject({
      kind: "DUPLICATE_CODE",
      safeToApply: false,
    });
  });
});


