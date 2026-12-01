import { describe, expect, it } from "vitest";

import { deriveLegacyStatusBundle, assertStatusBundleCoherent } from "./statusBundle";
import type { LegacyFicha } from "./types";

function ficha(overrides: Partial<LegacyFicha> = {}): LegacyFicha {
  return {
    fichnro: 1, nroficha: null, modalidad: "A", tipodoc: "DNI", nrodoc: "12345678",
    nombre: "Juan", apellido: "Perez", apellidom: null, lugarnac: null, fechanac: null, genero: "M",
    pais: "1", depa: "15", prov: "01", dist: "01", direccion: null, telefono: null, celular: null,
    correo: null, correo2: null, univ: null, nomuni: null, titulo: null, espe: null, espe2: null,
    anioi: null, anioe: null, empresa: null, area: null, cargo: null, direcemp: null, rucemp: null,
    tlfemp: null, correoemp: null, dniaval1: null, codaval1: null, nombreaval1: null, correoaval1: null,
    dniaval2: null, codaval2: null, nombreaval2: null, correoaval2: null, montot: null, moneda: null,
    comprobante: null, compruc: null, comprazon: null, compdirec: null, compcorreo: null, carta: null,
    voucher: null, estado: null, fechaparob: null, intestaval1: null, intestaval2: null,
    fectraaval1: null, fectraaval2: null, fechapago: null, fechareg: null, fotoper: null,
    documentoadj: null, declaracion_jurada: null, cv_documento: null, val_asociados: null,
    val_logistica: null, enviado_comite: null, fecha_envio_comite: null,
    colegio: null, nrocolegio: null, anexoemp: null, ciclo: null,
    ...overrides,
  };
}

describe("deriveLegacyStatusBundle", () => {
  it("COMPLETED (ACTIVE) a todas las areas APPROVED + pago PAID + avales APPROVED", () => {
    const bundle = deriveLegacyStatusBundle(ficha({ estado: "I", modalidad: "A", intestaval1: 1, intestaval2: 1, montot: "100", fechapago: "2020-01-01" }));
    expect(bundle.generalStatus).toBe("COMPLETED");
    expect(bundle.associatesStatus).toBe("APPROVED");
    expect(bundle.logisticsStatus).toBe("APPROVED");
    expect(bundle.committeeStatus).toBe("APPROVED");
    expect(bundle.paymentStatus).toBe("PAID");
    expect(assertStatusBundleCoherent(bundle, false).coherent).toBe(true);
  });

  it("COMPLETED (STUDENT) a coherente sin pago ni avales", () => {
    const bundle = deriveLegacyStatusBundle(ficha({ estado: "I", modalidad: "E" }));
    expect(bundle.generalStatus).toBe("COMPLETED");
    expect(assertStatusBundleCoherent(bundle, true).coherent).toBe(true);
  });

  it("REJECTED a areas REJECTED (coherente)", () => {
    const bundle = deriveLegacyStatusBundle(ficha({ estado: "N", modalidad: "A" }));
    expect(bundle.generalStatus).toBe("REJECTED");
    expect(bundle.associatesStatus).toBe("REJECTED");
    expect(assertStatusBundleCoherent(bundle, false).coherent).toBe(true);
  });

  it("PENDING a todas PENDING (coherente)", () => {
    const bundle = deriveLegacyStatusBundle(ficha({ estado: "P", modalidad: "A" }));
    expect(bundle.generalStatus).toBe("PENDING");
    expect(assertStatusBundleCoherent(bundle, false).coherent).toBe(true);
  });

  it("detecta incoherencia si un bundle arbitrario contradice el derivado", () => {
    const bundle = deriveLegacyStatusBundle(ficha({ estado: "P", modalidad: "A" }));
    const incoherent = { ...bundle, generalStatus: "COMPLETED" as const };
    expect(assertStatusBundleCoherent(incoherent, false).coherent).toBe(false);
  });
});
