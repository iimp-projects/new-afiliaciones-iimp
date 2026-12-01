import { describe, expect, it, vi } from "vitest";
import { situationFor } from "@/modules/afiliaciones/associates-integration/Tests/siePersonFixtures";
import type { InstitutionalPersonLookupBusinessResult } from "../Services/institutionalPersonLookupApi";
import {
  canSubmitInstitutionalPersonLookup,
  createInitialInstitutionalPersonLookupState,
  InstitutionalPersonLookupController,
  type InstitutionalPersonLookupFn,
  type InstitutionalPersonLookupState,
} from "../Services/institutionalPersonLookupController";

const found: InstitutionalPersonLookupBusinessResult = {
  kind: "FOUND",
  correlationId: "corr-found",
  person: {
    codigo: "P0000001234",
    tipoDocumento: "DNI",
    nombres: "Ana",
    apellidoPaterno: "Perez",
    apellidoMaterno: "Gomez",
    dadoDeBaja: false,
    fallecido: false,
  },
  situation: situationFor("ASOCIADO_EXISTENTE"),
  message: "SIE registra a la persona como asociada vigente.",
};

const notFound: InstitutionalPersonLookupBusinessResult = {
  kind: "NOT_FOUND",
  correlationId: "corr-nf",
  message: "No se encontró una persona con ese documento en SIE.",
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolver) => { resolve = resolver; });
  return { promise, resolve };
}

function setup(lookupImpl?: InstitutionalPersonLookupFn) {
  const states: InstitutionalPersonLookupState[] = [];
  const lookup = vi.fn<InstitutionalPersonLookupFn>(lookupImpl);
  const controller = new InstitutionalPersonLookupController(lookup, (state) => states.push(state));
  return { controller, lookup, states, last: () => states[states.length - 1] };
}

describe("InstitutionalPersonLookupController", () => {
  it("inicia en DNI y limpia la identidad al abrir/cerrar", () => {
    const { controller, last } = setup();
    expect(controller.getState()).toEqual(createInitialInstitutionalPersonLookupState());

    controller.setDocumentType("CE");
    controller.setDocumentNumber("001234567-8");
    expect(last()).toMatchObject({ documentType: "CE", documentNumber: "001234567-8" });

    controller.close();
    expect(last()).toEqual(createInitialInstitutionalPersonLookupState());
  });

  it("cambia el tipo y limpia número/resultado", () => {
    const { controller, last } = setup();
    controller.setDocumentNumber("41000057");
    controller.setDocumentType("PASSPORT");
    expect(last()).toMatchObject({ documentType: "PASSPORT", documentNumber: "", status: "idle", result: null });
    controller.setDocumentType("OTHER");
    expect(last()?.documentType).toBe("PASSPORT");
  });

  it("valida el documento antes de consultar", async () => {
    const { controller, lookup, last } = setup();
    controller.setDocumentNumber("123");

    const result = await controller.submit();

    expect(result).toBeNull();
    expect(lookup).not.toHaveBeenCalled();
    expect(last()?.fieldError).toBe("El DNI debe tener 8 dígitos.");
  });

  it("consulta, marca loading y devuelve el resultado FOUND", async () => {
    const deferredResult = deferred<InstitutionalPersonLookupBusinessResult>();
    const { controller, lookup, last } = setup(() => deferredResult.promise);
    controller.setDocumentNumber("  00012345  ");

    const pending = controller.submit();
    expect(last()?.status).toBe("loading");
    expect(lookup).toHaveBeenCalledWith(
      { tipoDocumento: "DNI", numeroDocumento: "00012345" },
      { signal: expect.any(AbortSignal) },
    );

    deferredResult.resolve(found);
    await expect(pending).resolves.toBe(found);
    expect(last()).toMatchObject({ status: "result", result: found, fieldError: null });
  });

  it("mapea PASSPORT al tipo del contrato", async () => {
    const { controller, lookup } = setup(async () => found);
    controller.setDocumentType("PASSPORT");
    controller.setDocumentNumber("P14138404");

    await controller.submit();

    expect(lookup).toHaveBeenCalledWith(
      { tipoDocumento: "PASSPORT", numeroDocumento: "P14138404" },
      { signal: expect.any(AbortSignal) },
    );
  });

  it("evita doble submit mientras está en curso", async () => {
    const deferredResult = deferred<InstitutionalPersonLookupBusinessResult>();
    const { controller, lookup } = setup(() => deferredResult.promise);
    controller.setDocumentNumber("41000057");

    const first = controller.submit();
    const second = await controller.submit();
    expect(second).toBeNull();
    expect(lookup).toHaveBeenCalledTimes(1);

    deferredResult.resolve(found);
    await first;
  });

  it("descarta una respuesta obsoleta cuando cambia la identidad", async () => {
    const firstResult = deferred<InstitutionalPersonLookupBusinessResult>();
    const secondResult = deferred<InstitutionalPersonLookupBusinessResult>();
    const lookup = vi.fn<InstitutionalPersonLookupFn>()
      .mockImplementationOnce(() => firstResult.promise)
      .mockImplementationOnce(() => secondResult.promise);
    const states: InstitutionalPersonLookupState[] = [];
    const controller = new InstitutionalPersonLookupController(lookup, (state) => states.push(state));

    controller.setDocumentNumber("41000057");
    const first = controller.submit();
    controller.setDocumentNumber("87654321");
    const second = controller.submit();

    secondResult.resolve(notFound);
    await second;
    firstResult.resolve(found);
    await first;

    const last = states[states.length - 1];
    expect(last.status).toBe("result");
    expect(last.result?.kind).toBe("NOT_FOUND");
  });

  it("aborta y limpia al cerrar durante una consulta", async () => {
    const deferredResult = deferred<InstitutionalPersonLookupBusinessResult>();
    let signal: AbortSignal | undefined;
    const { controller, last } = setup((_, options) => {
      signal = options?.signal;
      return deferredResult.promise;
    });
    controller.setDocumentNumber("41000057");
    const pending = controller.submit();

    controller.close();
    expect(signal?.aborted).toBe(true);
    deferredResult.resolve(found);
    await pending;

    expect(last()).toEqual(createInitialInstitutionalPersonLookupState());
  });

  it("mantiene errores técnicos como error, no como NOT_FOUND", async () => {
    const { controller, last } = setup(async () => ({
      kind: "ERROR",
      code: "SIE_TIMEOUT",
      message: "SIE no respondió.",
      retryAfterSeconds: 10,
    }));
    controller.setDocumentNumber("41000057");

    const result = await controller.submit();

    expect(result).toBeNull();
    expect(last()).toMatchObject({ status: "error", result: null });
    expect(last()?.error).toMatchObject({ code: "SIE_TIMEOUT", retryAfterSeconds: 10 });
  });

  it("convierte una excepción inesperada en error de red", async () => {
    const { controller, last } = setup(async () => { throw new Error("boom"); });
    controller.setDocumentNumber("41000057");

    await controller.submit();

    expect(last()?.error).toMatchObject({ code: "NETWORK_ERROR" });
  });

  it("respeta el estado loading y el cooldown", () => {
    const state = createInitialInstitutionalPersonLookupState();
    expect(canSubmitInstitutionalPersonLookup(state, 0)).toBe(true);
    expect(canSubmitInstitutionalPersonLookup({ ...state, status: "loading" }, 0)).toBe(false);
    expect(canSubmitInstitutionalPersonLookup(state, 3)).toBe(false);
  });
});
