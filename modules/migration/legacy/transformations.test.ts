import { describe, expect, it } from "vitest";

import {
  buildDocumentReferences,
  compareStatusRules,
  determineStatuses,
  determineStatusesPatch,
  isValidDocumentReference,
  mapAffiliateType,
  mapDocumentType,
  mapGender,
  normalizeStr,
  parseFullName,
  resolveApplicationCode,
  resolvePhones,
  resolveTrackingCode,
} from "./transformations";
import type { LegacyFicha } from "./types";

const fichaBase: LegacyFicha = {
  fichnro: 1,
  nroficha: null,
  modalidad: null,
  tipodoc: null,
  nrodoc: null,
  nombre: null,
  apellido: null,
  apellidom: null,
  lugarnac: null,
  fechanac: null,
  genero: null,
  pais: null,
  depa: null,
  prov: null,
  dist: null,
  direccion: null,
  telefono: null,
  celular: null,
  correo: null,
  correo2: null,
  univ: null,
  nomuni: null,
  titulo: null,
  espe: null,
  espe2: null,
  anioi: null,
  anioe: null,
  empresa: null,
  area: null,
  cargo: null,
  direcemp: null,
  rucemp: null,
  tlfemp: null,
  correoemp: null,
  dniaval1: null,
  codaval1: null,
  nombreaval1: null,
  correoaval1: null,
  dniaval2: null,
  codaval2: null,
  nombreaval2: null,
  correoaval2: null,
  montot: null,
  moneda: null,
  comprobante: null,
  compruc: null,
  comprazon: null,
  compdirec: null,
  compcorreo: null,
  carta: null,
  voucher: null,
  estado: null,
  fechaparob: null,
  intestaval1: null,
  intestaval2: null,
  fectraaval1: null,
  fectraaval2: null,
  fechapago: null,
  fechareg: null,
  fotoper: null,
  documentoadj: null,
  declaracion_jurada: null,
  cv_documento: null,
  val_asociados: null,
  val_logistica: null,
  enviado_comite: null,
  fecha_envio_comite: null,
  colegio: null,
  nrocolegio: null,
  anexoemp: null,
  ciclo: null,
};

describe("normalizeStr", () => {
  it("quita tildes, espacios y pasa a mayusculas", () => {
    expect(normalizeStr("  Ingenieria de Minas ")).toBe("INGENIERIA DE MINAS");
  });
  it("devuelve cadena vacia para valores nulos", () => {
    expect(normalizeStr(null)).toBe("");
    expect(normalizeStr(undefined)).toBe("");
  });
});

describe("mapDocumentType (consolidado)", () => {
  it("mapea DNI y sus codigos", () => {
    expect(mapDocumentType("DNI")).toBe("DNI");
    expect(mapDocumentType("1")).toBe("DNI");
  });
  it("mapea CE y sus variantes (incluye '4' de fase3)", () => {
    expect(mapDocumentType("CE")).toBe("CE");
    expect(mapDocumentType("2")).toBe("CE");
    expect(mapDocumentType("4")).toBe("CE");
    expect(mapDocumentType("C.E")).toBe("CE");
  });
  it("mapea pasaporte y sus codigos (incluye '7' de fase3)", () => {
    expect(mapDocumentType("PAS")).toBe("PASSPORT");
    expect(mapDocumentType("PASSPORT")).toBe("PASSPORT");
    expect(mapDocumentType("3")).toBe("PASSPORT");
    expect(mapDocumentType("7")).toBe("PASSPORT");
  });
  it("devuelve OTHER para valores desconocidos o nulos", () => {
    expect(mapDocumentType("XYZ")).toBe("OTHER");
    expect(mapDocumentType(null)).toBe("OTHER");
  });
});

describe("mapGender", () => {
  it("mapea masculino/femenino y default OTHER", () => {
    expect(mapGender("M")).toBe("MALE");
    expect(mapGender("Masculino")).toBe("MALE");
    expect(mapGender("F")).toBe("FEMALE");
    expect(mapGender("Femenino")).toBe("FEMALE");
    expect(mapGender("otro")).toBe("OTHER");
    expect(mapGender(null)).toBe("OTHER");
  });
});

describe("mapAffiliateType", () => {
  it("E a STUDENT, resto a ACTIVE", () => {
    expect(mapAffiliateType("E")).toBe("STUDENT");
    expect(mapAffiliateType("A")).toBe("ACTIVE");
    expect(mapAffiliateType(null)).toBe("ACTIVE");
  });
});

describe("determineStatuses", () => {
  it("N y A a REJECTED", () => {
    expect(determineStatuses("N")).toEqual({ appStatus: "REJECTED", sponsorStatus: "REJECTED" });
    expect(determineStatuses("A")).toEqual({ appStatus: "REJECTED", sponsorStatus: "REJECTED" });
  });
  it("P a PENDING", () => {
    expect(determineStatuses("P")).toEqual({ appStatus: "PENDING", sponsorStatus: "PENDING" });
  });
  it("I a COMPLETED / APPROVED", () => {
    expect(determineStatuses("I")).toEqual({ appStatus: "COMPLETED", sponsorStatus: "APPROVED" });
  });
  it("E/VA/VL a UNDER_EVALUACION", () => {
    expect(determineStatuses("E").appStatus).toBe("UNDER_EVALUACION");
    expect(determineStatuses("VA").appStatus).toBe("UNDER_EVALUACION");
  });
  it("desconocido a UNDER_EVALUACION", () => {
    expect(determineStatuses("XYZ").appStatus).toBe("UNDER_EVALUACION");
  });
  it("nulo/ausente a PENDING (default de fase3)", () => {
    expect(determineStatuses(null)).toEqual({ appStatus: "PENDING", sponsorStatus: "PENDING" });
  });
});

describe("determineStatusesPatch (regla historica de parche, solo comparacion)", () => {
  it("usa un vocabulario distinto (R/O/A)", () => {
    expect(determineStatusesPatch("R", null)).toBe("REJECTED");
    expect(determineStatusesPatch("O", null)).toBe("OBSERVED");
    expect(determineStatusesPatch("A", null)).toBe("READY_FOR_PAYMENT");
    expect(determineStatusesPatch("A", "PAGADO")).toBe("COMPLETED");
    expect(determineStatusesPatch("I", null)).toBe("UNDER_EVALUACION");
  });
});

describe("compareStatusRules (fase3 vs parche)", () => {
  it("diverge para el vocabulario legacy real (I/A/N/P/E)", () => {
    expect(compareStatusRules("I", null)).toEqual({ fase3: "COMPLETED", patch: "UNDER_EVALUACION" });
    expect(compareStatusRules("A", null)).toEqual({ fase3: "REJECTED", patch: "READY_FOR_PAYMENT" });
    expect(compareStatusRules("N", null)).toEqual({ fase3: "REJECTED", patch: "UNDER_EVALUACION" });
    expect(compareStatusRules("P", null)).toEqual({ fase3: "PENDING", patch: "UNDER_EVALUACION" });
  });
  it("coinciden solo para E", () => {
    expect(compareStatusRules("E", null)).toEqual({ fase3: "UNDER_EVALUACION", patch: "UNDER_EVALUACION" });
  });
});

describe("parseFullName", () => {
  it("2 partes a apellido + nombre", () => {
    expect(parseFullName("Perez Juan")).toEqual({ first: "Juan", paternal: "Perez", maternal: "" });
  });
  it("3 partes a apellidos + nombre", () => {
    expect(parseFullName("Perez Gomez Juan")).toEqual({ first: "Juan", paternal: "Perez", maternal: "Gomez" });
  });
  it("4+ partes a primer nombre compuesto", () => {
    expect(parseFullName("Perez Gomez Juan Carlos")).toEqual({ first: "Juan Carlos", paternal: "Perez", maternal: "Gomez" });
  });
  it("vacio a placeholder de aval", () => {
    expect(parseFullName("")).toEqual({ first: "Aval", paternal: "Por Definir", maternal: "" });
  });
});

describe("resolvePhones", () => {
  it("sin telefono devuelve null (no fabrica '000000000')", () => {
    expect(resolvePhones(null, null)).toBeNull();
    expect(resolvePhones("", "000000000")).toBeNull();
  });
  it("solo celular", () => {
    expect(resolvePhones("999123456", null)).toEqual({ mainPhone: "999123456", landline: null });
  });
  it("celular + fijo a landline separado", () => {
    expect(resolvePhones("999123456", "01456789")).toEqual({ mainPhone: "999123456", landline: "01456789" });
  });
  it("solo fijo", () => {
    expect(resolvePhones(null, "01456789")).toEqual({ mainPhone: "01456789", landline: null });
  });
});

describe("resolveTrackingCode / resolveApplicationCode (determinismo)", () => {
  it("trackingCode es estable y derivado de fichnro", () => {
    expect(resolveTrackingCode(1234)).toBe("LEGACY-1234");
    expect(resolveTrackingCode(1234)).toBe(resolveTrackingCode(1234));
  });
  it("applicationCode usa nroficha o fallback estable", () => {
    expect(resolveApplicationCode("F-001", 7)).toBe("F-001");
    expect(resolveApplicationCode(null, 7)).toBe("LEGACY-7");
  });
});

describe("buildDocumentReferences", () => {
  it("mapea cada columna a su categoria de forma determinista", () => {
    const ficha = {
      ...fichaBase,
      fotoper: "abc.jpg",
      documentoadj: "dni.pdf",
      cv_documento: "cv.pdf",
      declaracion_jurada: "dj.pdf",
      carta: "carta.pdf",
      voucher: "pago.pdf",
    };
    expect(buildDocumentReferences(ficha)).toEqual([
      { fileName: "abc.jpg", category: "OTHER" },
      { fileName: "dni.pdf", category: "ID_DOCUMENT" },
      { fileName: "cv.pdf", category: "CV" },
      { fileName: "dj.pdf", category: "SWORN_DECLARATION" },
      { fileName: "carta.pdf", category: "RECOMMENDATION_LETTER" },
      { fileName: "pago.pdf", category: "PAYMENT_VOUCHER" },
    ]);
  });

  it("descarta genericos e invalidos", () => {
    const ficha = {
      ...fichaBase,
      fotoper: "index.php",
      documentoadj: "01",
      carta: "sinfoto.jpg",
    };
    expect(buildDocumentReferences(ficha)).toEqual([]);
  });

  it("usa voucher como fuente del comprobante de pago y deduplica por nombre (primera categoria)", () => {
    const ficha = { ...fichaBase, voucher: "pago.pdf", carta: "pago.pdf" };
    const refs = buildDocumentReferences(ficha);
    expect(refs.filter((r) => r.fileName === "pago.pdf")).toHaveLength(1);
    expect(refs.find((r) => r.fileName === "pago.pdf")?.category).toBe("RECOMMENDATION_LETTER");
  });

  it("no deja que la marca 'comprobante' oculte el voucher real", () => {
    const ficha = { ...fichaBase, comprobante: "03", voucher: "pago.pdf" };
    const refs = buildDocumentReferences(ficha);
    expect(refs.find((r) => r.fileName === "pago.pdf")?.category).toBe("PAYMENT_VOUCHER");
  });
});

describe("isValidDocumentReference", () => {
  it("rechaza vacio, genericos y numericos cortos", () => {
    expect(isValidDocumentReference("")).toBe(false);
    expect(isValidDocumentReference("index.php")).toBe(false);
    expect(isValidDocumentReference("sinfoto.jpg")).toBe(false);
    expect(isValidDocumentReference("01")).toBe(false);
    expect(isValidDocumentReference("03")).toBe(false);
  });
  it("acepta nombres de archivo reales", () => {
    expect(isValidDocumentReference("084cf27a5377b2736ce91589b129589f.png")).toBe(true);
  });
});
