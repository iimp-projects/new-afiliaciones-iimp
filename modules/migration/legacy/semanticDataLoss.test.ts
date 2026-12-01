import { describe, expect, it } from "vitest";

import { assertNoSemanticDataLoss } from "./semanticDataLoss";
import { transformFicha } from "./transform";
import type { CatalogResolver, DocumentStorage } from "./transform";
import type { LegacyFicha } from "./types";

const storage: DocumentStorage = { baseUrl: "https://b", prefix: "p/" };
const resolver: CatalogResolver = {
  resolveCountry: () => 1, resolveDepartment: () => 2, resolveProvince: () => 3, resolveDistrict: () => 4,
  resolveUniversity: (n) => (n ? 10 : null), resolveSpecialty: (n) => (n ? 20 : null),
  resolveCompany: (n) => (n ? 30 : null), resolvePosition: (n) => (n ? 40 : null),
};

function ficha(overrides: Partial<LegacyFicha> = {}): LegacyFicha {
  return {
    fichnro: 1, nroficha: "F-1", modalidad: "A", tipodoc: "DNI", nrodoc: "12345678",
    nombre: "Juan", apellido: "Perez", apellidom: null, lugarnac: null, fechanac: null, genero: "M",
    pais: "1", depa: "15", prov: "01", dist: "01", direccion: null, telefono: null, celular: "999123456",
    correo: "a@b.c", correo2: null, univ: null, nomuni: "UNIVERSIDAD", titulo: "Ing", espe: "Minas", espe2: null,
    anioi: null, anioe: null, empresa: "Minera", area: null, cargo: "Ingeniero", direcemp: null, rucemp: null,
    tlfemp: null, correoemp: null, dniaval1: null, codaval1: null, nombreaval1: null, correoaval1: null,
    dniaval2: null, codaval2: null, nombreaval2: null, correoaval2: null, montot: null, moneda: null,
    comprobante: null, compruc: null, comprazon: null, compdirec: null, compcorreo: null, carta: null,
    voucher: null, estado: "P", fechaparob: null, intestaval1: null, intestaval2: null,
    fectraaval1: null, fectraaval2: null, fechapago: null, fechareg: null, fotoper: null,
    documentoadj: null, declaracion_jurada: null, cv_documento: null, val_asociados: null,
    val_logistica: null, enviado_comite: null, fecha_envio_comite: null,
    colegio: null, nrocolegio: null, anexoemp: null, ciclo: null,
    ...overrides,
  };
}

describe("assertNoSemanticDataLoss (R26.9)", () => {
  it("no lanza cuando el nombre legacy se preserva aunque el FK sea null", () => {
    const t = transformFicha(ficha(), resolver, storage)!;
    expect(() => assertNoSemanticDataLoss(t)).not.toThrow();
  });

  it("lanza si companyId null y companyName ausente", () => {
    const t = transformFicha(ficha(), resolver, storage)!;
    const broken = { ...t, employment: { ...t.employment!, companyId: null, companyName: null } };
    expect(() => assertNoSemanticDataLoss(broken)).toThrow(/company/);
  });

  it("lanza si positionId null y positionName ausente", () => {
    const t = transformFicha(ficha(), resolver, storage)!;
    const broken = { ...t, employment: { ...t.employment!, positionId: null, positionName: null } };
    expect(() => assertNoSemanticDataLoss(broken)).toThrow(/position/);
  });
});
