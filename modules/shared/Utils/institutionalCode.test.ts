import { describe, expect, it } from "vitest";
import {
  detectMultipleVigenteCodes,
  isValidInstitutionalCode,
  selectCurrentInstitutionalCode,
  selectPrincipalInstitutionalCode,
  type InstitutionalCodeRecord,
} from "./institutionalCode";

type Rec = InstitutionalCodeRecord;

const rec = (code: string, opts: Partial<Omit<Rec, "externalCode">> = {}): Rec => ({
  externalCode: code,
  linkStatus: "LINKED",
  ...opts,
});

describe("selectPrincipalInstitutionalCode", () => {
  it("persona con un único código vigente: lo selecciona", () => {
    expect(selectPrincipalInstitutionalCode([rec("03120", { vigente: true })])).toBe("03120");
  });

  it("persona con un único código y sin vigencia sincronizada (legacy): lo devuelve", () => {
    expect(selectPrincipalInstitutionalCode([rec("03120", { sourceType: "A" })])).toBe("03120");
  });

  it("reincorporación: selecciona el nuevo código vigente y descarta el histórico", () => {
    const records = [
      rec("03120", { sourceType: "R", vigente: false }),
      rec("12644", { sourceType: "A", vigente: true }),
    ];
    expect(selectPrincipalInstitutionalCode(records)).toBe("12644");
  });

  it("persona con múltiples códigos históricos y ninguno vigente: no promueve ninguno", () => {
    const records = [
      rec("03120", { sourceType: "R", vigente: false }),
      rec("04200", { sourceType: "X", vigente: false }),
      rec("05310", { sourceType: "F", vigente: false }),
    ];
    expect(selectPrincipalInstitutionalCode(records)).toBeNull();
  });

  it("persona con dos códigos vigentes: selecciona el numéricamente mayor (contrato oficial)", () => {
    const records = [
      rec("10168", { sourceType: "A", vigente: true }),
      rec("10254", { sourceType: "A", vigente: true }),
    ];
    expect(selectPrincipalInstitutionalCode(records)).toBe("10254");
  });

  it("cambio de estado A→X: el flag Vigente=false manda sobre el estado local A", () => {
    // El IIMP reporta Tipo=X y Vigente=false; local aún conserva sourceType=A.
    const records = [
      rec("00185", { sourceType: "A", vigente: false }),
    ];
    expect(selectPrincipalInstitutionalCode(records)).toBeNull();
  });

  it("preserva los ceros a la izquierda al seleccionar y desempatar", () => {
    const records = [
      rec("00099", { vigente: true }),
      rec("00123", { vigente: true }),
    ];
    expect(selectPrincipalInstitutionalCode(records)).toBe("00123");

    const single = [rec("00012", { vigente: true })];
    expect(selectPrincipalInstitutionalCode(single)).toBe("00012");
  });

  it("el desempate numérico no altera el padding (01234 > 00099)", () => {
    const records = [
      rec("00099", { vigente: true }),
      rec("01234", { vigente: true }),
    ];
    expect(selectPrincipalInstitutionalCode(records)).toBe("01234");
  });

  it("excluye códigos especiales y no vinculados", () => {
    expect(selectPrincipalInstitutionalCode([rec("99990004", { vigente: true })])).toBeNull();
    expect(selectPrincipalInstitutionalCode([rec("00012", { linkStatus: "CONFLICT", vigente: true })])).toBeNull();
    expect(selectPrincipalInstitutionalCode([rec("00012", { linkStatus: "UNLINKED", vigente: true })])).toBeNull();
  });

  it("sin registros devuelve null", () => {
    expect(selectPrincipalInstitutionalCode([])).toBeNull();
    expect(selectPrincipalInstitutionalCode(null)).toBeNull();
    expect(selectPrincipalInstitutionalCode(undefined)).toBeNull();
  });

  it("sin vigencia sincronizada (todos null) conserva la selección legacy", () => {
    const records = [
      rec("03120", { sourceType: "X" }),
      rec("12644", { sourceType: "A" }),
    ];
    expect(selectPrincipalInstitutionalCode(records)).toBe("12644");
  });

  it("es idempotente y no muta la entrada", () => {
    const records = [
      rec("10168", { vigente: true }),
      rec("10254", { vigente: true }),
    ];
    const snapshot = JSON.stringify(records);
    expect(selectPrincipalInstitutionalCode(records)).toBe("10254");
    expect(selectPrincipalInstitutionalCode(records)).toBe("10254");
    expect(JSON.stringify(records)).toBe(snapshot);
  });
});

describe("detectMultipleVigenteCodes", () => {
  it("detecta dos códigos vigentes", () => {
    expect(detectMultipleVigenteCodes([rec("10168", { vigente: true }), rec("10254", { vigente: true })])).toEqual(["10168", "10254"]);
  });

  it("no reporta cuando hay uno o ninguno", () => {
    expect(detectMultipleVigenteCodes([rec("10168", { vigente: true }), rec("10254", { vigente: false })])).toEqual([]);
    expect(detectMultipleVigenteCodes([rec("10168", { vigente: false }), rec("10254", { vigente: false })])).toEqual([]);
  });
});

describe("selectCurrentInstitutionalCode (retrocompatibilidad)", () => {
  it("un solo código histórico se muestra", () => {
    expect(selectCurrentInstitutionalCode([rec("03120", { sourceType: "X" })])).toBe("03120");
  });

  it("varios códigos con un único estado vigente", () => {
    expect(selectCurrentInstitutionalCode([rec("03120", { sourceType: "X" }), rec("12644", { sourceType: "A" })])).toBe("12644");
  });
});

describe("isValidInstitutionalCode", () => {
  it("valida códigos de 5 dígitos y rechaza el especial", () => {
    expect(isValidInstitutionalCode("00012")).toBe(true);
    expect(isValidInstitutionalCode("12644")).toBe(true);
    expect(isValidInstitutionalCode("99990004")).toBe(false);
    expect(isValidInstitutionalCode("123")).toBe(false);
    expect(isValidInstitutionalCode("ABCDE")).toBe(false);
    expect(isValidInstitutionalCode(null)).toBe(false);
  });
});
