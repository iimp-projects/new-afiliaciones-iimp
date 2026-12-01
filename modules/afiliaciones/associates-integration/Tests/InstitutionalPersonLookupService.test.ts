import { describe, expect, it, vi } from "vitest";
import {
  institutionalPersonLookupService,
  InstitutionalPersonLookupService,
  messageForClassification,
  toSieDocumentType,
} from "../Services/InstitutionalPersonLookupService";
import { SiePersonLookupError, type SiePersonClassification } from "../Models/SiePersonLookup";
import {
  ambiguousResponse,
  foundResponse,
  notFoundResponse,
} from "./siePersonFixtures";

function serviceWith(response: ReturnType<typeof foundResponse> | ReturnType<typeof notFoundResponse> | ReturnType<typeof ambiguousResponse>) {
  const lookup = vi.fn().mockResolvedValue(response);
  const service = new InstitutionalPersonLookupService({ client: { lookup } });
  return { service, lookup };
}

const context = { correlationId: "corr-service-1234" };

describe("InstitutionalPersonLookupService", () => {
  it("expone FOUND con EPeCod, SocCod y datos institucionales", async () => {
    const { service, lookup } = serviceWith(foundResponse("ASOCIADO_EXISTENTE"));

    const result = await service.lookup({ tipoDocumento: "DNI", numeroDocumento: "41000057" }, context);

    expect(lookup).toHaveBeenCalledWith(
      { tipoDocumento: "DNI", numeroDocumento: "41000057" },
      { correlationId: "corr-service-1234" },
    );
    expect(result).toMatchObject({
      outcome: "FOUND",
      correlationId: "corr-service-1234",
      person: { codigo: "P0000001234" },
      situation: { codigoAsociado: "06268", clasificacionIngreso: "ASOCIADO_EXISTENTE" },
      message: messageForClassification("ASOCIADO_EXISTENTE"),
    });
    if (result.outcome === "FOUND") expect(result.reason).toBe(result.situation.motivo);
  });

  it.each([
    ["NUEVO", "no registra"],
    ["REINGRESO", "reincorporación"],
    ["ASOCIADO_EXISTENTE", "asociada vigente"],
    ["BLOQUEADO", "bloquea"],
    ["REVISION_MANUAL", "revisión manual"],
  ] as const)("traduce la clasificación %s a un mensaje de negocio", async (classification, fragment) => {
    const { service } = serviceWith(foundResponse(classification));
    const result = await service.lookup({ tipoDocumento: "DNI", numeroDocumento: "41000057" }, context);
    expect(result.outcome).toBe("FOUND");
    if (result.outcome === "FOUND") expect(result.message).toContain(fragment);
  });

  it("distingue NOT_FOUND y AMBIGUOUS sin inventar persona", async () => {
    const notFound = serviceWith(notFoundResponse()).service;
    const ambiguous = serviceWith(ambiguousResponse(2)).service;

    const notFoundResult = await notFound.lookup({ tipoDocumento: "DNI", numeroDocumento: "41000057" }, context);
    const ambiguousResult = await ambiguous.lookup({ tipoDocumento: "DNI", numeroDocumento: "41000057" }, context);

    expect(notFoundResult).toEqual({
      outcome: "NOT_FOUND",
      correlationId: "corr-service-1234",
      message: "No se encontró una persona con ese documento en SIE.",
    });
    expect(ambiguousResult).toEqual({
      outcome: "AMBIGUOUS",
      correlationId: "corr-service-1234",
      coincidencias: 2,
      message: "SIE reportó múltiples coincidencias para ese documento; se requiere revisión manual.",
    });
  });

  it("mapea PASSPORT/PASAPORTE a PASAPORTE y conserva ceros", async () => {
    const { service, lookup } = serviceWith(foundResponse());

    await service.lookup({ tipoDocumento: "PASSPORT", numeroDocumento: "00012345" }, context);
    await service.lookup({ tipoDocumento: "PASAPORTE", numeroDocumento: "00012345" }, context);
    await service.lookup({ tipoDocumento: "CE", numeroDocumento: "001234567-8" }, context);

    expect(lookup).toHaveBeenNthCalledWith(
      1,
      { tipoDocumento: "PASAPORTE", numeroDocumento: "00012345" },
      { correlationId: "corr-service-1234" },
    );
    expect(lookup).toHaveBeenNthCalledWith(
      2,
      { tipoDocumento: "PASAPORTE", numeroDocumento: "00012345" },
      { correlationId: "corr-service-1234" },
    );
    expect(lookup).toHaveBeenNthCalledWith(
      3,
      { tipoDocumento: "CE", numeroDocumento: "001234567-8" },
      { correlationId: "corr-service-1234" },
    );
  });

  it("rechaza una identidad inválida antes de consultar SIE", async () => {
    const { service, lookup } = serviceWith(foundResponse());

    await expect(
      service.lookup({ tipoDocumento: "DNI", numeroDocumento: "123" }, context),
    ).rejects.toMatchObject({ code: "INVALID_REQUEST" });
    expect(lookup).not.toHaveBeenCalled();
  });

  it("propaga errores técnicos y nunca los convierte en NOT_FOUND", async () => {
    const timeout = new SiePersonLookupError("SIE no respondió a tiempo.", {
      code: "SIE_TIMEOUT",
      retryable: true,
      attempts: 3,
    });
    const lookup = vi.fn().mockRejectedValue(timeout);
    const service = new InstitutionalPersonLookupService({ client: { lookup } });

    await expect(
      service.lookup({ tipoDocumento: "DNI", numeroDocumento: "41000057" }, context),
    ).rejects.toBe(timeout);
  });

  it("mantiene la persona con datos nulos sin inventar valores", async () => {
    const { service } = serviceWith(
      foundResponse("ASOCIADO_EXISTENTE", { persona: { nombres: null, apellidoMaterno: null } }),
    );
    const result = await service.lookup({ tipoDocumento: "DNI", numeroDocumento: "41000057" }, context);
    expect(result.outcome).toBe("FOUND");
    if (result.outcome === "FOUND") {
      expect(result.person.nombres).toBeNull();
      expect(result.person.apellidoMaterno).toBeNull();
    }
  });

  it("expone los helpers de mapeo", () => {
    expect(toSieDocumentType("PASSPORT")).toBe("PASAPORTE");
    expect(toSieDocumentType("PASAPORTE")).toBe("PASAPORTE");
    expect(toSieDocumentType("DNI")).toBe("DNI");
    const classifications: SiePersonClassification[] = ["NUEVO", "REINGRESO", "ASOCIADO_EXISTENTE", "BLOQUEADO", "REVISION_MANUAL"];
    for (const classification of classifications) {
      expect(messageForClassification(classification).length).toBeGreaterThan(10);
    }
  });

  it("expone una instancia de servicio sin estado persistente", () => {
    expect(institutionalPersonLookupService).toBeInstanceOf(InstitutionalPersonLookupService);
  });
});
