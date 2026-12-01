import { describe, expect, it } from "vitest";
import {
  institutionalPersonLookupRequestSchema,
  siePersonLookupResponseSchema,
} from "../Schemas/SiePersonLookupSchemas";
import {
  ambiguousResponse,
  foundResponse,
  notFoundResponse,
  person,
} from "./siePersonFixtures";

describe("institutionalPersonLookupRequestSchema", () => {
  it("acepta DNI y conserva ceros a la izquierda", () => {
    const parsed = institutionalPersonLookupRequestSchema.safeParse({
      tipoDocumento: "DNI",
      numeroDocumento: "00012345",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.numeroDocumento).toBe("00012345");
  });

  it("mapea PASSPORT/PASAPORTE y conserva guiones de extranjeros", () => {
    const passport = institutionalPersonLookupRequestSchema.safeParse({
      tipoDocumento: "PASSPORT",
      numeroDocumento: "P14138404",
    });
    const alias = institutionalPersonLookupRequestSchema.safeParse({
      tipoDocumento: "PASAPORTE",
      numeroDocumento: "P14138404",
    });
    const ce = institutionalPersonLookupRequestSchema.safeParse({
      tipoDocumento: "CE",
      numeroDocumento: "001234567-8",
    });

    expect(passport.success && passport.data.tipoDocumento).toBe("PASSPORT");
    expect(alias.success && alias.data.tipoDocumento).toBe("PASSPORT");
    expect(ce.success && ce.data.numeroDocumento).toBe("001234567-8");
  });

  it("recorta espacios externos sin eliminar ceros ni guiones", () => {
    const parsed = institutionalPersonLookupRequestSchema.safeParse({
      tipoDocumento: "DNI",
      numeroDocumento: "  00012345  ",
    });
    expect(parsed.success && parsed.data.numeroDocumento).toBe("00012345");
  });

  it.each([
    ["DNI", "1234567"],
    ["DNI", "1234567A"],
    ["CE", "0012345678901234"],
    ["CE", "00123!"],
    ["PASSPORT", ""],
    ["OTHER", "12345678"],
    ["RUC", "20123456789"],
  ])("rechaza %s/%s", (tipoDocumento, numeroDocumento) => {
    expect(institutionalPersonLookupRequestSchema.safeParse({ tipoDocumento, numeroDocumento }).success).toBe(false);
  });
});

describe("siePersonLookupResponseSchema", () => {
  it("acepta FOUND en todas las clasificaciones válidas", () => {
    for (const classification of ["NUEVO", "REINGRESO", "ASOCIADO_EXISTENTE", "BLOQUEADO", "REVISION_MANUAL"] as const) {
      expect(siePersonLookupResponseSchema.safeParse(foundResponse(classification)).success).toBe(true);
    }
  });

  it("acepta NOT_FOUND y AMBIGUOUS", () => {
    expect(siePersonLookupResponseSchema.safeParse(notFoundResponse()).success).toBe(true);
    expect(siePersonLookupResponseSchema.safeParse(ambiguousResponse()).success).toBe(true);
  });

  it("rechaza FOUND sin persona o sin situación", () => {
    expect(siePersonLookupResponseSchema.safeParse({ ...foundResponse(), persona: null }).success).toBe(false);
    expect(siePersonLookupResponseSchema.safeParse({ ...foundResponse(), situacionInstitucional: null }).success).toBe(false);
  });

  it("rechaza NOT_FOUND con estado/persona incoherentes", () => {
    expect(siePersonLookupResponseSchema.safeParse({ ...notFoundResponse(), estado: true }).success).toBe(false);
    expect(siePersonLookupResponseSchema.safeParse({ ...notFoundResponse(), persona: person() }).success).toBe(false);
    expect(siePersonLookupResponseSchema.safeParse({ ...notFoundResponse(), motivo: null }).success).toBe(false);
  });

  it("rechaza AMBIGUOUS con menos de dos coincidencias", () => {
    expect(siePersonLookupResponseSchema.safeParse({ ...ambiguousResponse(), coincidencias: 1 }).success).toBe(false);
    expect(siePersonLookupResponseSchema.safeParse({ ...ambiguousResponse(), coincidencias: null }).success).toBe(false);
  });

  it("rechaza NUEVO con registro/código y REINGRESO sin permiso de reingreso", () => {
    expect(
      siePersonLookupResponseSchema.safeParse(
        foundResponse("NUEVO", { situation: { tieneRegistro: true, codigoAsociado: "06268", cantidadRegistros: 1 } }),
      ).success,
    ).toBe(false);

    expect(
      siePersonLookupResponseSchema.safeParse(
        foundResponse("REINGRESO", { situation: { reingresoPermitido: false } }),
      ).success,
    ).toBe(false);
  });

  it("rechaza conteo histórico incoherente y fechas imposibles", () => {
    expect(
      siePersonLookupResponseSchema.safeParse(
        foundResponse("ASOCIADO_EXISTENTE", { situation: { cantidadRegistros: 2, cantidadRegistrosHistoricos: 0 } }),
      ).success,
    ).toBe(false);

    expect(
      siePersonLookupResponseSchema.safeParse(
        foundResponse("ASOCIADO_EXISTENTE", { situation: { fechaIncorporacion: "2026-02-30" } }),
      ).success,
    ).toBe(false);
  });

  it("rechaza una clasificación desconocida", () => {
    const response = foundResponse();
    if (response.situacionInstitucional) {
      (response.situacionInstitucional as { clasificacionIngreso: string }).clasificacionIngreso = "OTRA";
    }
    expect(siePersonLookupResponseSchema.safeParse(response).success).toBe(false);
  });

  it("mantiene los datos personales nulos cuando no existen", () => {
    const parsed = siePersonLookupResponseSchema.safeParse(
      foundResponse("ASOCIADO_EXISTENTE", { persona: { nombres: null, apellidoMaterno: null } }),
    );
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.persona?.nombres).toBeNull();
      expect(parsed.data.persona?.apellidoMaterno).toBeNull();
    }
  });
});
