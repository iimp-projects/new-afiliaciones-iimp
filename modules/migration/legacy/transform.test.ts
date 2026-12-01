import { describe, expect, it } from "vitest";

import { transformFicha, transformGroup, type DocumentStorage } from "./transform";
import type { CatalogResolver } from "./transform";
import type { LegacyFicha } from "./types";

const storage: DocumentStorage = { baseUrl: "https://bucket.s3.us-east-2.amazonaws.com", prefix: "afiliaciones/legacy/documents/" };

const resolver: CatalogResolver = {
  resolveCountry: (id) => (id ? 1 : null),
  resolveDepartment: () => 2,
  resolveProvince: () => 3,
  resolveDistrict: () => 4,
  resolveUniversity: (name) => (name ? 10 : null),
  resolveSpecialty: (name) => (name ? 20 : null),
  resolveCompany: (name) => (name ? 30 : null),
  resolvePosition: (name) => (name ? 40 : null),
};

function ficha(overrides: Partial<LegacyFicha> = {}): LegacyFicha {
  return {
    fichnro: 42,
    nroficha: "F-0042",
    modalidad: "A",
    tipodoc: "DNI",
    nrodoc: "12345678",
    nombre: "Juan",
    apellido: "Perez",
    apellidom: "Gomez",
    lugarnac: "Lima",
    fechanac: "1990-01-01",
    genero: "M",
    pais: "1",
    depa: "15",
    prov: "01",
    dist: "01",
    direccion: "Av Siempre Viva 123",
    telefono: null,
    celular: "999123456",
    correo: "juan@example.com",
    correo2: null,
    univ: null,
    nomuni: "UNIVERSIDAD NACIONAL",
    titulo: "Ingeniero",
    espe: "Minas",
    espe2: null,
    anioi: "2010",
    anioe: "2015",
    empresa: "Minera SAC",
    area: "Operaciones",
    cargo: "Ingeniero",
    direcemp: "Jr Empresa 1",
    rucemp: "20123456789",
    tlfemp: "014000000",
    anexoemp: "101",
    correoemp: "empresa@example.com",
    dniaval1: "11111111",
    codaval1: "001",
    nombreaval1: "Lopez Ana",
    correoaval1: "aval@example.com",
    dniaval2: null,
    codaval2: null,
    nombreaval2: null,
    correoaval2: null,
    montot: "100",
    moneda: "Soles",
    comprobante: "03",
    compruc: null,
    comprazon: null,
    compdirec: null,
    compcorreo: null,
    carta: "carta.pdf",
    voucher: "pago.pdf",
    estado: "I",
    fechaparob: null,
    intestaval1: 1,
    intestaval2: null,
    fectraaval1: "2020-01-01T00:00:00Z",
    fectraaval2: null,
    fechapago: "2020-02-01T00:00:00Z",
    fechareg: "2019-12-01T00:00:00Z",
    fotoper: "foto.jpg",
    documentoadj: "dni.pdf",
    declaracion_jurada: "dj.pdf",
    cv_documento: "cv.pdf",
    val_asociados: 1,
    val_logistica: null,
    enviado_comite: null,
    fecha_envio_comite: null,
    colegio: "CIP",
    nrocolegio: "12345",
    ciclo: null,
    ...overrides,
  };
}

describe("transformFicha", () => {
  it("produce un DTO determinista y consistente", () => {
    const result = transformFicha(ficha(), resolver, storage)!;
    expect(result.person.documentNumber).toBe("12345678");
    expect(result.person.documentType).toBe("DNI");
    expect(result.application.trackingCode).toBe("LEGACY-42");
    expect(result.application.applicationCode).toBe("F-0042");
    expect(result.application.status).toBe("COMPLETED");
    expect(result.application.affiliateType).toBe("ACTIVE");
    expect(result.contacts[0]).toMatchObject({ phoneNumber: "999123456", isPrimary: true });
    expect(result.address).toEqual({ street: "Av Siempre Viva 123", countryId: 1, departmentId: 2, provinceId: 3, districtId: 4 });
    expect(result.endorsements).toHaveLength(1);
    expect(result.payment).toMatchObject({ totalAmount: 100, currency: "PEN", status: "PAID" });
    expect(result.documents.map((d) => d.category)).toEqual(["OTHER", "ID_DOCUMENT", "CV", "SWORN_DECLARATION", "RECOMMENDATION_LETTER", "PAYMENT_VOUCHER"]);
    expect(result.academic).toMatchObject({ professionalAssociation: "CIP", licenseNumber: "12345" });
    expect(result.employment).toMatchObject({ positionId: 40, workExtension: "101" });
  });

  it("es determinista: dos llamadas con la misma entrada devuelven lo mismo", () => {
    expect(JSON.stringify(transformFicha(ficha(), resolver, storage))).toBe(JSON.stringify(transformFicha(ficha(), resolver, storage)));
  });

  it("retorna null para fichas sin documento", () => {
    expect(transformFicha(ficha({ nrodoc: null }), resolver, storage)).toBeNull();
    expect(transformFicha(ficha({ nrodoc: "   " }), resolver, storage)).toBeNull();
  });

  it("no fabrica contacto cuando no hay telefono ni correo", () => {
    const result = transformFicha(ficha({ celular: null, telefono: null, correo: null, correo2: null }), resolver, storage)!;
    expect(result.contacts).toEqual([]);
  });

  it("mapea estudiante desde modalidad E y usa espe2", () => {
    const result = transformFicha(ficha({ modalidad: "E", espe2: "Ing. Ambiental" }), resolver, storage)!;
    expect(result.application.affiliateType).toBe("STUDENT");
  });

  it("normaliza trackingCode sin Date.now", () => {
    const a = transformFicha(ficha({ fichnro: 100 }), resolver, storage)!;
    expect(a.application.trackingCode).toBe("LEGACY-100");
  });

  it("mapea ciclo STUDENT valido 7-10 a termOrSemester y rechaza invalido", () => {
    const valid = transformFicha(ficha({ modalidad: "E", ciclo: "9" }), resolver, storage)!;
    expect(valid.academic.termOrSemester).toBe("9");
    const invalid = transformFicha(ficha({ modalidad: "E", ciclo: "12" }), resolver, storage)!;
    expect(invalid.academic.termOrSemester).toBeNull();
    const active = transformFicha(ficha({ modalidad: "A", ciclo: "9" }), resolver, storage)!;
    expect(active.academic.termOrSemester).toBeNull();
  });
});

describe("transformGroup (agregacion historica de documentos)", () => {
  it("conserva documentos de todas las fichas del grupo, no solo la canonica", () => {
    const antigua = ficha({ fichnro: 1, fotoper: "foto_antigua.jpg", carta: "carta_antigua.pdf", comprobante: null, voucher: null, documentoadj: null, declaracion_jurada: null, cv_documento: null });
    const canonica = ficha({ fichnro: 2, fotoper: "foto_nueva.jpg", carta: null, voucher: "pago_nuevo.pdf" });
    const result = transformGroup([canonica, antigua], resolver, storage)!;

    expect(result.person.documentNumber).toBe("12345678");
    expect(result.application.trackingCode).toBe("LEGACY-2");
    const names = result.documents.map((d) => d.fileName);
    expect(names).toContain("foto_antigua.jpg");
    expect(names).toContain("carta_antigua.pdf");
    expect(names).toContain("foto_nueva.jpg");
    expect(names).toContain("pago_nuevo.pdf");
  });

  it("construye storageKey y fileUrl desde la configuracion", () => {
    const result = transformFicha(ficha({ fotoper: "foto.jpg" }), resolver, storage)!;
    const doc = result.documents.find((d) => d.fileName === "foto.jpg")!;
    expect(doc.storageKey).toBe("afiliaciones/legacy/documents/foto.jpg");
    expect(doc.fileUrl).toBe("https://bucket.s3.us-east-2.amazonaws.com/afiliaciones/legacy/documents/foto.jpg");
  });

  it("deduplica por nombre preservando la primera aparicion", () => {
    const a = ficha({ fichnro: 1, carta: "dup.pdf", comprobante: null, voucher: null });
    const b = ficha({ fichnro: 2, voucher: "dup.pdf" });
    const result = transformGroup([a, b], resolver, storage)!;
    expect(result.documents.filter((d) => d.fileName === "dup.pdf")).toHaveLength(1);
  });
});
