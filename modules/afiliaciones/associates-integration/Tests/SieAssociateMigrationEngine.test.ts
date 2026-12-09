import { describe, expect, it } from "vitest";
import {
  assertCanApply,
  isPlanStale,
  normalizeDocumentIdentity,
  planMigration,
  type LocalState,
  type UniverseAssociate,
} from "../Services/SieAssociateMigrationEngine";

const uni = (overrides: Partial<UniverseAssociate> = {}): UniverseAssociate => ({
  documentType: "1",
  documentNumber: "71234567",
  code: "00012",
  tipo: "A",
  tipoDescripcion: "Activo",
  vigente: true,
  nombres: "Juan",
  apellidoPaterno: "Perez",
  apellidoMaterno: "Gomez",
  ...overrides,
});

const person = (id: number, overrides: Partial<LocalState["persons"][number]> = {}): LocalState["persons"][number] => ({
  id,
  documentType: "DNI",
  documentNumber: "71234567",
  associateCode: null,
  firstName: "Juan",
  paternalLastName: "Perez",
  maternalLastName: "Gomez",
  ...overrides,
});

const record = (code: string, overrides: Partial<LocalState["records"][number]> = {}): LocalState["records"][number] => ({
  id: Number(code),
  externalCode: code,
  sourceDocumentType: "1",
  documentNumber: "71234567",
  sourceType: "A",
  sourceDescription: "Activo",
  personId: 1,
  linkStatus: "LINKED",
  vigente: null,
  ...overrides,
});

const emptyLocal = (overrides: Partial<LocalState> = {}): LocalState => ({ persons: [], records: [], categories: [{ code: "A", mappedAffiliateType: "ACTIVE" }], ...overrides });

function countBy(plan: ReturnType<typeof planMigration>, category: string): number {
  return plan.counts[category as keyof typeof plan.counts] ?? 0;
}

describe("normalizeDocumentIdentity", () => {
  it("conserva DNI y RUC con ceros a la izquierda", () => {
    expect(normalizeDocumentIdentity("1", "07123456")).toBe("07123456");
    expect(normalizeDocumentIdentity("6", "20123456789")).toBe("20123456789");
  });

  it("quita ceros a la izquierda en CE y pasaporte numéricos (letra y enum)", () => {
    expect(normalizeDocumentIdentity("4", "000306633")).toBe("306633");
    expect(normalizeDocumentIdentity("4", "306633")).toBe("306633");
    expect(normalizeDocumentIdentity("7", "000236465")).toBe("236465");
    expect(normalizeDocumentIdentity("7", "00213")).toBe("213");
    expect(normalizeDocumentIdentity("CE", "000306633")).toBe("306633");
    expect(normalizeDocumentIdentity("PASSPORT", "00213")).toBe("213");
  });

  it("conserva CE/pasaporte alfanuméricos y quita guiones", () => {
    expect(normalizeDocumentIdentity("4", "N-71430")).toBe("N71430");
    expect(normalizeDocumentIdentity("7", "10908552-9")).toBe("109085529");
    expect(normalizeDocumentIdentity("7", "VB277138")).toBe("VB277138");
  });
});

describe("SieAssociateMigrationEngine", () => {
  it("es determinista: mismo universo y estado local producen el mismo plan y huella", () => {
    const universe = [uni({ code: "00001" }), uni({ code: "00002", vigente: false, tipo: "X" })];
    const local = emptyLocal({ persons: [person(1)] });
    const a = planMigration(universe, local);
    const b = planMigration(universe, local);
    expect(a.fingerprint).toBe(b.fingerprint);
    expect(a.operations.map((o) => o.id)).toEqual(b.operations.map((o) => o.id));
    expect(a.counts).toEqual(b.counts);
  });

  it("clasifica INSERT_PERSON + INSERT_ASSOCIATE_CODE para una identidad nueva", () => {
    const plan = planMigration([uni()], emptyLocal());
    expect(countBy(plan, "INSERT_PERSON")).toBe(1);
    expect(countBy(plan, "INSERT_ASSOCIATE_CODE")).toBe(1);
  });

  it("clasifica INSERT_ASSOCIATE_CODE para una reincorporación (persona existente)", () => {
    const plan = planMigration([uni({ code: "12644" })], emptyLocal({ persons: [person(1)] }));
    expect(countBy(plan, "INSERT_ASSOCIATE_CODE")).toBe(1);
    expect(countBy(plan, "INSERT_PERSON")).toBe(0);
  });

  it("clasifica LINK_EXISTING_PERSON cuando el registro local no tiene persona", () => {
    const plan = planMigration([uni()], emptyLocal({ persons: [person(1)], records: [record("00012", { personId: null })] }));
    expect(countBy(plan, "LINK_EXISTING_PERSON")).toBe(1);
  });

  it("clasifica UPDATE_INSTITUTIONAL_STATUS ante deriva A→X", () => {
    const plan = planMigration([uni({ tipo: "X", tipoDescripcion: "Separado", vigente: false })], emptyLocal({ persons: [person(1)], records: [record("00012", { sourceType: "A" })] }));
    expect(countBy(plan, "UPDATE_INSTITUTIONAL_STATUS")).toBe(1);
    expect(countBy(plan, "BACKFILL_VIGENTE")).toBe(1);
  });

  it("clasifica BACKFILL_VIGENTE cuando la vigencia local es null", () => {
    const plan = planMigration([uni()], emptyLocal({ persons: [person(1)], records: [record("00012", { vigente: null })] }));
    expect(countBy(plan, "BACKFILL_VIGENTE")).toBe(1);
    expect(countBy(plan, "MATCH")).toBe(0);
  });

  it("clasifica IDENTITY_CONFLICT por documento ambiguo (dos personas locales)", () => {
    const plan = planMigration([uni()], emptyLocal({ persons: [person(1), person(2)] }));
    expect(countBy(plan, "IDENTITY_CONFLICT")).toBe(1);
    expect(countBy(plan, "INSERT_PERSON")).toBe(0);
  });

  it("clasifica IDENTITY_CONFLICT cuando el código está vinculado a otra persona", () => {
    const plan = planMigration([uni()], emptyLocal({ persons: [person(1)], records: [record("00012", { personId: 2 })] }));
    expect(countBy(plan, "IDENTITY_CONFLICT")).toBe(1);
  });

  it("detecta MULTIPLE_CURRENT_CODES y preserva el histórico (mayor numérico)", () => {
    const universe = [
      uni({ code: "10168", vigente: true }),
      uni({ code: "10254", vigente: true }),
    ];
    const plan = planMigration(universe, emptyLocal({ persons: [person(1)] }));
    expect(countBy(plan, "MULTIPLE_CURRENT_CODES")).toBe(1);
    expect(countBy(plan, "PRESERVE_HISTORICAL_CODE")).toBe(1);
  });

  it("preserva códigos históricos y no promueve ninguno a principal (CLEAR_PRINCIPAL_CODE)", () => {
    const universe = [uni({ code: "03120", tipo: "X", tipoDescripcion: "Separado", vigente: false })];
    const local = emptyLocal({ persons: [person(1, { associateCode: "03120" })], records: [record("03120", { sourceType: "X", sourceDescription: "Separado" })] });
    const plan = planMigration(universe, local);
    expect(countBy(plan, "CLEAR_PRINCIPAL_CODE")).toBe(1);
    expect(plan.projected.personsWithoutVigente).toBe(1);
  });

  it("emite UPDATE_PRINCIPAL_CODE al reincorporarse con un nuevo código vigente", () => {
    const universe = [
      uni({ code: "03120", tipo: "R", tipoDescripcion: "Renunciante", vigente: false }),
      uni({ code: "12644", tipo: "A", tipoDescripcion: "Activo", vigente: true }),
    ];
    const local = emptyLocal({
      persons: [person(1, { associateCode: "03120" })],
      records: [record("03120", { sourceType: "R", sourceDescription: "Renunciante" })],
    });
    const plan = planMigration(universe, local);
    expect(countBy(plan, "UPDATE_PRINCIPAL_CODE")).toBe(1);
  });

  it("clasifica LOCAL_ONLY_RECORD para códigos locales sin par en la API", () => {
    const plan = planMigration([uni({ code: "00012" })], emptyLocal({ records: [record("99990004", { personId: null })] }));
    expect(countBy(plan, "LOCAL_ONLY_RECORD")).toBe(1);
  });

  it("la huella cambia si cambia el universo (rechaza manifiestos desactualizados)", () => {
    const a = planMigration([uni({ code: "00001" })], emptyLocal());
    const b = planMigration([uni({ code: "00001" }), uni({ code: "00002" })], emptyLocal());
    expect(a.fingerprint).not.toBe(b.fingerprint);
    expect(isPlanStale(a, b.fingerprint)).toBe(true);
    expect(isPlanStale(a, a.fingerprint)).toBe(false);
  });

  it("guarda anti-APPLY: rechaza APPLY sin confirmación, entorno no autorizado o modo distinto", () => {
    const plan = planMigration([uni()], emptyLocal(), "PREVIEW");
    expect(() => assertCanApply(plan, plan.fingerprint, { environment: "local", authorizedEnvironments: ["local"], confirm: true })).toThrow(/APPLY/);

    const applyPlan = planMigration([uni()], emptyLocal(), "APPLY");
    expect(() => assertCanApply(applyPlan, applyPlan.fingerprint, { environment: "local", authorizedEnvironments: ["local"], confirm: false })).toThrow(/confirm/);
    expect(() => assertCanApply(applyPlan, applyPlan.fingerprint, { environment: "qa", authorizedEnvironments: ["local"], confirm: true })).toThrow(/entorno/);
    expect(() => assertCanApply(applyPlan, "other-fingerprint", { environment: "local", authorizedEnvironments: ["local"], confirm: true })).toThrow(/desactualizado/);
  });
});
