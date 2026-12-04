import { describe, expect, it, vi } from "vitest";
import { foundResult, situationFor } from "./siePersonFixtures";
import { SiePersonLookupConfigurationError } from "../Config/SiePersonLookupConfig";
import { SiePersonLookupError, type InstitutionalPersonLookupResult } from "../Models/SiePersonLookup";
import type {
  InstitutionalPersonLinkRecord,
  PersonIdentitySnapshot,
} from "../Models/InstitutionalPersonLink";
import type { InstitutionalPersonLinkRepository } from "../Repositories/InstitutionalPersonLinkRepository";
import { InstitutionalPersonLinkService } from "../Services/InstitutionalPersonLinkService";

function person(overrides: Partial<PersonIdentitySnapshot> = {}): PersonIdentitySnapshot {
  return {
    id: 1,
    documentType: "DNI",
    documentNumber: "41000057",
    firstName: "Ana",
    paternalLastName: "Perez",
    maternalLastName: "Gomez",
    associateCode: "A-00001",
    sieRecords: [],
    ...overrides,
  };
}

function link(overrides: Partial<InstitutionalPersonLinkRecord> = {}): InstitutionalPersonLinkRecord {
  return {
    id: 10,
    personId: 1,
    epeCod: "P0000001234",
    linkedAt: new Date("2026-11-30T12:00:00.000Z"),
    lastVerifiedAt: new Date("2026-11-30T12:00:00.000Z"),
    source: "ADMINISTRATIVE_LINK",
    linkedByUserId: 7,
    createdAt: new Date("2026-11-30T12:00:00.000Z"),
    updatedAt: new Date("2026-11-30T12:00:00.000Z"),
    ...overrides,
  };
}

function repository(overrides: Record<string, unknown> = {}) {
  const repo = {
    getPerson: vi.fn().mockResolvedValue(person()),
    getLinkByPerson: vi.fn().mockResolvedValue(null),
    getLinkByEpeCod: vi.fn().mockResolvedValue(null),
    createLinkAndAudit: vi.fn().mockResolvedValue({ kind: "CREATED", link: link() }),
    auditOnly: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  return repo as unknown as InstitutionalPersonLinkRepository & typeof repo;
}

function serviceWith(
  lookupResult: InstitutionalPersonLookupResult | (() => Promise<InstitutionalPersonLookupResult>) = foundResult(),
  repo = repository(),
) {
  const lookup = vi.fn(
    typeof lookupResult === "function"
      ? (lookupResult as () => Promise<InstitutionalPersonLookupResult>)
      : async () => lookupResult,
  );
  const service = new InstitutionalPersonLinkService({ repository: repo, lookup });
  return { service, lookup, repo };
}

const input = { actorUserId: 7, correlationId: "corr-link-1234", expectedEpeCod: "P0000001234" };

describe("InstitutionalPersonLinkService.getStatus", () => {
  it("devuelve PENDING sin vínculo ni revisión", async () => {
    const { service } = serviceWith();
    await expect(service.getStatus(1)).resolves.toMatchObject({
      status: "PENDING",
      link: null,
      reviewRequired: false,
      internalCode: "A-00001",
      institutionalCode: null,
    });
  });

  it("devuelve LINKED con el vínculo persistido", async () => {
    const repo = repository({ getLinkByPerson: vi.fn().mockResolvedValue(link()) });
    const { service } = serviceWith(foundResult(), repo);
    await expect(service.getStatus(1)).resolves.toMatchObject({
      status: "LINKED",
      link: { epeCod: "P0000001234" },
    });
  });

  it("marca REVIEW_REQUIRED cuando hay múltiples registros LINKED", async () => {
    const repo = repository({
      getPerson: vi.fn().mockResolvedValue(person({
        sieRecords: [
          { externalCode: "07819", linkStatus: "LINKED", sourceType: "A", updatedAt: new Date("2026-11-30T12:00:00.000Z") },
          { externalCode: "12570", linkStatus: "LINKED", sourceType: "X", updatedAt: new Date("2026-10-07T12:00:00.000Z") },
        ],
      })),
    });
    const { service } = serviceWith(foundResult(), repo);
    await expect(service.getStatus(1)).resolves.toMatchObject({
      status: "REVIEW_REQUIRED",
      reviewRequired: true,
      reasons: ["MULTIPLE_SIE_RECORDS"],
      institutionalCode: "07819",
    });
  });

  it("devuelve PERSON_NOT_FOUND para una persona local inexistente", async () => {
    const repo = repository({ getPerson: vi.fn().mockResolvedValue(null) });
    const { service } = serviceWith(foundResult(), repo);
    await expect(service.getStatus(999)).rejects.toMatchObject({ code: "PERSON_NOT_FOUND" });
  });
});

describe("InstitutionalPersonLinkService.link — éxito e idempotencia", () => {
  it("crea el vínculo con la identidad verificada fresh de SIE", async () => {
    const { service, lookup, repo } = serviceWith();

    await expect(service.link(1, input)).resolves.toMatchObject({
      status: "LINKED",
      link: { epeCod: "P0000001234" },
    });

    expect(lookup).toHaveBeenCalledWith(
      { tipoDocumento: "DNI", numeroDocumento: "41000057" },
      { correlationId: "corr-link-1234" },
    );
    expect(repo.createLinkAndAudit).toHaveBeenCalledWith(expect.objectContaining({
      personId: 1,
      epeCod: "P0000001234",
      source: "ADMINISTRATIVE_LINK",
      actorUserId: 7,
      correlationId: "corr-link-1234",
    }));
  });

  it("es idempotente si ya existe el mismo EPeCod", async () => {
    const repo = repository({ getLinkByPerson: vi.fn().mockResolvedValue(link()) });
    const { service, lookup } = serviceWith(foundResult(), repo);

    await expect(service.link(1, input)).resolves.toMatchObject({ status: "ALREADY_LINKED" });
    expect(lookup).not.toHaveBeenCalled();
    expect(repo.auditOnly).toHaveBeenCalledWith(expect.objectContaining({ action: "SIE_PERSON_LINK_VERIFIED" }));
  });

  it("permite vincular identidad de asociado separado sin reincorporar", async () => {
    const { service, repo } = serviceWith(foundResult("REINGRESO"));

    await expect(service.link(1, input)).resolves.toMatchObject({ status: "LINKED" });
    expect(repo.createLinkAndAudit).toHaveBeenCalled();
    expect(repo.createLinkAndAudit).not.toHaveBeenCalledWith(expect.objectContaining({ newStatus: expect.anything() }));
  });

  it("permite vincular persona NUEVA sin membresía", async () => {
    const { service } = serviceWith(foundResult("NUEVO"));
    await expect(service.link(1, input)).resolves.toMatchObject({ status: "LINKED" });
  });
});

describe("InstitutionalPersonLinkService.link — conflictos y restricciones", () => {
  it("no crea nada si la persona local no existe", async () => {
    const repo = repository({ getPerson: vi.fn().mockResolvedValue(null) });
    const { service, lookup } = serviceWith(foundResult(), repo);
    await expect(service.link(1, input)).rejects.toMatchObject({ code: "PERSON_NOT_FOUND" });
    expect(lookup).not.toHaveBeenCalled();
  });

  it("distingue SIE sin persona", async () => {
    const { service } = serviceWith({ outcome: "NOT_FOUND", correlationId: "c", message: "No existe." });
    await expect(service.link(1, input)).rejects.toMatchObject({ code: "SIE_PERSON_NOT_FOUND" });
  });

  it("bloquea identidad ambigua", async () => {
    const { service } = serviceWith({ outcome: "AMBIGUOUS", correlationId: "c", coincidencias: 2, message: "Ambigua." });
    await expect(service.link(1, input)).rejects.toMatchObject({ code: "AMBIGUOUS_IDENTITY" });
  });

  it("bloquea nombres contradictorios", async () => {
    const { service } = serviceWith(foundResult("ASOCIADO_EXISTENTE", { persona: { nombres: "Otra" } }));
    await expect(service.link(1, input)).rejects.toMatchObject({ code: "IDENTITY_MISMATCH" });
  });

  it("rechaza un expectedEpeCod distinto al verificado", async () => {
    const { service } = serviceWith();
    await expect(service.link(1, { ...input, expectedEpeCod: "P0000009999" })).rejects.toMatchObject({ code: "IDENTITY_MISMATCH" });
  });

  it("bloquea a una persona ya vinculada a otro EPeCod", async () => {
    const repo = repository({ getLinkByPerson: vi.fn().mockResolvedValue(link({ epeCod: "P0000009999" })) });
    const { service } = serviceWith(foundResult(), repo);
    await expect(service.link(1, input)).rejects.toMatchObject({ code: "PERSON_ALREADY_LINKED" });
  });

  it("bloquea un EPeCod ya vinculado a otra persona", async () => {
    const repo = repository({ getLinkByEpeCod: vi.fn().mockResolvedValue(link({ personId: 2 })) });
    const { service } = serviceWith(foundResult(), repo);
    await expect(service.link(1, input)).rejects.toMatchObject({ code: "SIE_IDENTITY_ALREADY_LINKED" });
  });

  it.each([
    ["BLOQUEADO", "INSTITUTIONAL_RESTRICTION"],
    ["REVISION_MANUAL", "MANUAL_REVIEW_REQUIRED"],
  ] as const)("bloquea clasificación %s", async (classification, code) => {
    const { service } = serviceWith(foundResult(classification));
    await expect(service.link(1, input)).rejects.toMatchObject({ code });
  });

  it("bloquea fallecido/dado de baja", async () => {
    const { service } = serviceWith(foundResult("ASOCIADO_EXISTENTE", { persona: { fallecido: true } }));
    await expect(service.link(1, input)).rejects.toMatchObject({ code: "INSTITUTIONAL_RESTRICTION" });
  });

  it("bloquea revisión local por múltiples registros antes de consultar SIE", async () => {
    const repo = repository({
      getPerson: vi.fn().mockResolvedValue(person({
        sieRecords: [
          { externalCode: "07819", linkStatus: "LINKED", updatedAt: new Date() },
          { externalCode: "12570", linkStatus: "LINKED", updatedAt: new Date() },
        ],
      })),
    });
    const { service, lookup } = serviceWith(foundResult(), repo);
    await expect(service.link(1, input)).rejects.toMatchObject({ code: "MANUAL_REVIEW_REQUIRED" });
    expect(lookup).not.toHaveBeenCalled();
  });

  it("rechaza documentos no soportados", async () => {
    const repo = repository({ getPerson: vi.fn().mockResolvedValue(person({ documentType: "OTHER" })) });
    const { service, lookup } = serviceWith(foundResult(), repo);
    await expect(service.link(1, input)).rejects.toMatchObject({ code: "UNSUPPORTED_DOCUMENT" });
    expect(lookup).not.toHaveBeenCalled();
  });

  it("mapea SIE no disponible y configuración", async () => {
    const timeout = new SiePersonLookupError("timeout", { code: "SIE_TIMEOUT", retryable: true });
    const first = serviceWith(async () => { throw timeout; });
    await expect(first.service.link(1, input)).rejects.toMatchObject({ code: "SIE_UNAVAILABLE" });

    const configError = new SiePersonLookupConfigurationError("config", "INVALID");
    const second = serviceWith(async () => { throw configError; });
    await expect(second.service.link(1, input)).rejects.toMatchObject({ code: "CONFIGURATION_ERROR" });
  });

  it("maneja la carrera de unicidad reportada por el repositorio", async () => {
    const repo = repository({ createLinkAndAudit: vi.fn().mockResolvedValue({ kind: "SIE_IDENTITY_ALREADY_LINKED", link: link({ personId: 2 }) }) });
    const { service } = serviceWith(foundResult(), repo);
    await expect(service.link(1, input)).rejects.toMatchObject({ code: "SIE_IDENTITY_ALREADY_LINKED" });
  });

  it("audita conflictos sin documento ni nombres", async () => {
    const repo = repository({ getLinkByPerson: vi.fn().mockResolvedValue(link({ epeCod: "P0000009999" })) });
    const { service } = serviceWith(foundResult(), repo);
    await expect(service.link(1, input)).rejects.toMatchObject({ code: "PERSON_ALREADY_LINKED" });

    const serialized = JSON.stringify(repo.auditOnly.mock.calls);
    expect(serialized).not.toContain("41000057");
    expect(serialized).not.toContain("Ana");
  });
});

describe("link decision rules", () => {
  it("mantiene la clasificación disponible y no inventa estados", () => {
    expect(situationFor("NUEVO").clasificacionIngreso).toBe("NUEVO");
    expect(situationFor("REINGRESO").clasificacionIngreso).toBe("REINGRESO");
    expect(situationFor("BLOQUEADO").estado).toBe("F");
  });
});
