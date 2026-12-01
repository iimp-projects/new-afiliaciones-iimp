import { describe, expect, it } from "vitest";

import { buildLegacyDraftData } from "./draftData";
import { classifyFalseMergeGroup, classifyGroupForQuarantine, classifyIdentityGroup, classifySponsor } from "./classification";
import { transformFicha } from "./transform";
import type { CatalogResolver, DocumentStorage } from "./transform";
import type { LegacyFicha } from "./types";

const storage: DocumentStorage = { baseUrl: "https://b.s3.us-east-2.amazonaws.com", prefix: "afiliaciones/legacy/documents/" };
const resolver: CatalogResolver = {
  resolveCountry: (id) => (id ? 1 : null),
  resolveDepartment: () => 2,
  resolveProvince: () => 3,
  resolveDistrict: () => 4,
  resolveUniversity: (n) => (n ? 10 : null),
  resolveSpecialty: (n) => (n ? 20 : null),
  resolveCompany: (n) => (n ? 30 : null),
  resolvePosition: (n) => (n ? 40 : null),
};

function ficha(overrides: Partial<LegacyFicha> = {}): LegacyFicha {
  return {
    fichnro: 1, nroficha: "F-1", modalidad: "A", tipodoc: "DNI", nrodoc: "12345678",
    nombre: "Juan", apellido: "Perez", apellidom: "Gomez", lugarnac: null, fechanac: "1990-01-01", genero: "M",
    pais: "1", depa: "15", prov: "01", dist: "01", direccion: "Av 1", telefono: null, celular: "999123456",
    correo: "juan@x.com", correo2: null, univ: null, nomuni: "UNIVERSIDAD", titulo: "Ing", espe: "Minas", espe2: null,
    anioi: "2010", anioe: "2015", empresa: "Minera", area: null, cargo: "Ingeniero", direcemp: null, rucemp: null,
    tlfemp: null, correoemp: null, dniaval1: "11111111", codaval1: null, nombreaval1: "Lopez Ana", correoaval1: null,
    dniaval2: null, codaval2: null, nombreaval2: null, correoaval2: null, montot: "100", moneda: "Soles",
    comprobante: null, compruc: null, comprazon: null, compdirec: null, compcorreo: null, carta: null,
    voucher: null, estado: "I", fechaparob: null, intestaval1: 1, intestaval2: null,
    fectraaval1: null, fectraaval2: null, fechapago: "2020-01-01", fechareg: "2019-12-01", fotoper: null,
    documentoadj: null, declaracion_jurada: null, cv_documento: null, val_asociados: 1,
    val_logistica: null, enviado_comite: null, fecha_envio_comite: null,
    colegio: null, nrocolegio: null, anexoemp: null, ciclo: null,
    ...overrides,
  };
}

describe("buildLegacyDraftData (R11)", () => {
  it("produce estructura parseable compatible con ApplicationDraft", () => {
    const t = transformFicha(ficha(), resolver, storage)!;
    const draft = buildLegacyDraftData(t);
    expect(draft.membershipType).toBe("ACTIVE");
    expect(draft.personalInformation.names).toBe("Juan");
    expect(draft.personalInformation.primaryEmail).toBe("juan@x.com");
    expect(draft.personalInformation.departmentId).toBe(2);
    expect(draft.academicStudies[0]).toMatchObject({ specialtyId: 20, admissionYear: 2010, graduationYear: 2015 });
    expect(draft.employmentInformation).toMatchObject({ isUnemployed: false, companyName: "Minera", positionId: 40 });
    expect(draft.endorsements.declarationAccepted).toBe(true);
  });

  it("no inventa cycle/studentTermsAccepted para STUDENT", () => {
    const t = transformFicha(ficha({ modalidad: "E" }), resolver, storage)!;
    const draft = buildLegacyDraftData(t);
    expect(draft.membershipType).toBe("STUDENT");
    expect((draft.academicStudies[0] as any).cycle).toBeUndefined();
    expect((draft as any).studentTermsAccepted).toBeUndefined();
  });
});

describe("classifySponsor (R12)", () => {
  it("clasifica por correspondencia con asociado del target", () => {
    expect(classifySponsor("11111111", { activeAffiliate: true, inactiveAffiliate: false, personExists: true })).toBe("SPONSOR_MATCH_ACTIVE_AFFILIATE");
    expect(classifySponsor("11111111", { activeAffiliate: false, inactiveAffiliate: true, personExists: true })).toBe("SPONSOR_MATCH_INACTIVE_AFFILIATE");
    expect(classifySponsor("11111111", { activeAffiliate: false, inactiveAffiliate: false, personExists: true })).toBe("SPONSOR_PERSON_ONLY");
    expect(classifySponsor("11111111", { activeAffiliate: false, inactiveAffiliate: false, personExists: false })).toBe("SPONSOR_NOT_FOUND");
    expect(classifySponsor("123", { activeAffiliate: false, inactiveAffiliate: false, personExists: false })).toBe("SPONSOR_INVALID_IDENTIFIER");
  });
});

describe("classifyFalseMergeGroup (R16)", () => {
  it("EXACT_IDENTITY_STRONG_MATCH sin variacion", () => {
    expect(classifyFalseMergeGroup([ficha({ fichnro: 1 }), ficha({ fichnro: 2 })])).toBe("EXACT_IDENTITY_STRONG_MATCH");
  });

  it("LIKELY_DIFFERENT_PERSON con conflicto en campos estables", () => {
    const a = ficha({ fichnro: 1, correo: "a@x.com", celular: "999111111" });
    const b = ficha({ fichnro: 2, correo: "b@y.com", celular: "888222222", fechanac: "1995-01-01" });
    expect(classifyFalseMergeGroup([a, b])).toBe("LIKELY_DIFFERENT_PERSON");
  });
});

describe("classifyIdentityGroup (R18)", () => {
  it("SAME_IDENTITY_EVOLUTION con solo cambios mutables", () => {
    const a = ficha({ fichnro: 1, correo: "a@x.com" });
    const b = ficha({ fichnro: 2, correo: "b@y.com" });
    expect(classifyIdentityGroup([a, b])).toBe("SAME_IDENTITY_EVOLUTION");
  });

  it("STRONG_IDENTITY_CONFLICT con birthDate incompatible", () => {
    const a = ficha({ fichnro: 1, fechanac: "1990-01-01" });
    const b = ficha({ fichnro: 2, fechanac: "1985-05-05" });
    expect(classifyIdentityGroup([a, b])).toBe("STRONG_IDENTITY_CONFLICT");
  });

  it("SAME_IDENTITY_NAME_VARIATION con variacion de nombre sin conflicto estable", () => {
    const a = ficha({ fichnro: 1, nombre: "Juan" });
    const b = ficha({ fichnro: 2, nombre: "Juan Carlos" });
    expect(classifyIdentityGroup([a, b])).toBe("SAME_IDENTITY_NAME_VARIATION");
  });

  it("AMBIGUOUS_IDENTITY con nombres completamente distintos sin conflicto estable", () => {
    const a = ficha({ fichnro: 1, nombre: "Juan", apellido: "Perez", apellidom: null });
    const b = ficha({ fichnro: 2, nombre: "Maria", apellido: "Garcia", apellidom: null });
    expect(classifyIdentityGroup([a, b])).toBe("AMBIGUOUS_IDENTITY");
  });
});

describe("classifyGroupForQuarantine (R22.1)", () => {
  it("QUARANTINE para STRONG_IDENTITY_CONFLICT y AMBIGUOUS_IDENTITY", () => {
    const strong = [ficha({ fichnro: 1, fechanac: "1990-01-01" }), ficha({ fichnro: 2, fechanac: "1985-05-05" })];
    expect(classifyGroupForQuarantine(strong)).toBe("QUARANTINE");
    const ambiguous = [ficha({ fichnro: 1, nombre: "Juan", apellido: "Perez", apellidom: null }), ficha({ fichnro: 2, nombre: "Maria", apellido: "Garcia", apellidom: null })];
    expect(classifyGroupForQuarantine(ambiguous)).toBe("QUARANTINE");
  });

  it("MIGRATABLE para evolucion y variacion de nombre", () => {
    const evolution = [ficha({ fichnro: 1, correo: "a@x.com" }), ficha({ fichnro: 2, correo: "b@y.com" })];
    expect(classifyGroupForQuarantine(evolution)).toBe("MIGRATABLE");
    const variation = [ficha({ fichnro: 1, nombre: "Juan" }), ficha({ fichnro: 2, nombre: "Juan Carlos" })];
    expect(classifyGroupForQuarantine(variation)).toBe("MIGRATABLE");
  });
});
