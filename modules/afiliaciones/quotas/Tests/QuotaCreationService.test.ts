import { describe, expect, it, vi } from "vitest";
import { AssociatesApiError } from "@/modules/afiliaciones/associates-integration/Clients/AssociatesApiError";
import { QuotaCreationError, QuotaCreationService } from "../Services/QuotaCreationService";
import type { SieQuotaPreview } from "../Models/QuotaCreation";

const preview = (overrides: Partial<SieQuotaPreview> = {}): SieQuotaPreview => ({
  inicio: "2027-01-01",
  fin: "2027-12-31",
  anio: 2027,
  importe: "150.0000",
  moneda: "S/",
  tipo: "A",
  puede: true,
  motivo: null,
  ultimaFin: "2026-12-31",
  anticipada: false,
  lineas: null,
  socioCodigo: null,
  idempotencyKey: null,
  idempotente: false,
  ...overrides,
});

function person(overrides: Record<string, unknown> = {}) {
  return {
    id: 7,
    firstName: "Ana",
    paternalLastName: "Perez",
    maternalLastName: "Gomez",
    documentType: "DNI",
    documentNumber: "12345678",
    sieAssociateRecords: [{ externalCode: "00212", linkStatus: "LINKED", documentNumber: "12345678", sourceType: "A" }],
    ...overrides,
  };
}

function setup(overrides: Record<string, unknown> = {}) {
  const db = {
    person: { findUnique: vi.fn().mockResolvedValue(person()) },
    auditLog: { create: vi.fn().mockResolvedValue({ id: 1 }) },
  };
  const client = {
    previewNewQuota: vi.fn().mockResolvedValue(preview()),
    createNewQuota: vi.fn().mockResolvedValue(preview()),
    getAssociateState: vi.fn(),
    getAssociateStateForQuotas: vi.fn(),
  };
  const sync = { run: vi.fn().mockResolvedValue({ report: { status: "SUCCEEDED" }, universe: null }) };
  const service = new QuotaCreationService({
    db: db as never,
    client: client as never,
    sync: sync as never,
    enabled: () => true,
    ...overrides,
  } as never);
  return { service, db, client, sync };
}

describe("QuotaCreationService", () => {
  it("obtiene la vista previa con el SocCod institucional", async () => {
    const { service, client } = setup();

    const result = await service.preview(7);

    expect(client.previewNewQuota).toHaveBeenCalledWith("00212");
    expect(result.identity.institutionalCode).toBe("00212");
    expect(result.preview.puede).toBe(true);
  });

  it("bloquea si no existe un código SIE verificado", async () => {
    const { service, db } = setup();
    db.person.findUnique.mockResolvedValue(person({ sieAssociateRecords: [] }));

    await expect(service.preview(7)).rejects.toMatchObject({ code: "MISSING_INSTITUTIONAL_CODE", status: 409 });
  });

  it("bloquea códigos SIE ambiguos o documentos inconsistentes", async () => {
    const { service, db } = setup();
    db.person.findUnique.mockResolvedValue(person({
      sieAssociateRecords: [
        { externalCode: "00212", linkStatus: "LINKED", documentNumber: "12345678", sourceType: "A" },
        { externalCode: "00213", linkStatus: "LINKED", documentNumber: "12345678", sourceType: "A" },
      ],
    }));

    await expect(service.preview(7)).rejects.toMatchObject({ code: "AMBIGUOUS_INSTITUTIONAL_CODE", status: 409 });
  });

  it("crea en SIE y sincroniza solo ese asociado", async () => {
    const { service, client, sync, db } = setup();

    const result = await service.create(7, { id: 42 }, { idempotencyKey: "quota-key-1234567890" }, "corr-1");

    expect(client.previewNewQuota).toHaveBeenCalled();
    expect(client.createNewQuota).toHaveBeenCalledWith("00212", expect.objectContaining({
      idempotencyKey: "quota-key-1234567890",
      esperadoInicio: "2027-01-01",
      esperadoImporte: "150.0000",
    }));
    expect(sync.run).toHaveBeenCalledWith(expect.objectContaining({ mode: "PERSON", personIds: [7], dryRun: false, actorUserId: 42 }));
    expect(result.syncStatus).toBe("SYNCED");
    expect(db.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: "QUOTA_INDIVIDUAL_CREATE", userId: 42 }),
    }));
  });

  it("marca la sincronización pendiente si SIE creó pero falla la actualización local", async () => {
    const { service, sync } = setup();
    sync.run.mockRejectedValue(new Error("sync down"));

    const result = await service.create(7, { id: 42 }, { idempotencyKey: "quota-key-1234567890" }, "corr-2");

    expect(result.syncStatus).toBe("PENDING");
    expect(result.message).toContain("registrada en SIE");
  });

  it("acepta una respuesta idempotente sin duplicar la auditoría de creación", async () => {
    const { service, client } = setup();
    client.createNewQuota.mockResolvedValue(preview({ idempotente: true, idempotencyKey: "quota-key-1234567890" }));

    const result = await service.create(7, { id: 42 }, { idempotencyKey: "quota-key-1234567890" }, "corr-3");

    expect(result.idempotent).toBe(true);
    expect(result.message).toContain("no se duplicó");
  });

  it("no trata un timeout de SIE como una creación exitosa", async () => {
    const { service, client } = setup();
    client.createNewQuota.mockRejectedValue(new AssociatesApiError("timeout", {
      retryable: true,
      operation: "CREATE_NEW_QUOTA",
      kind: "TIMEOUT",
    }));

    await expect(service.create(7, { id: 42 }, { idempotencyKey: "quota-key-1234567890" }, "corr-4"))
      .rejects.toMatchObject({ code: "SIE_OPERATION_UNCERTAIN", status: 502 });
  });

  it("no crea cuando SIE rechaza la siguiente cuota", async () => {
    const { service, client } = setup();
    client.previewNewQuota.mockResolvedValue(preview({ puede: false, motivo: "Solo los socios Activos o Estudiantes tienen cuota" }));
    client.createNewQuota.mockRejectedValue(new AssociatesApiError("Solo los socios Activos o Estudiantes tienen cuota", {
      httpStatus: 409,
      retryable: false,
      operation: "CREATE_NEW_QUOTA",
    }));

    await expect(service.create(7, { id: 42 }, { idempotencyKey: "quota-key-1234567890" }, "corr-5"))
      .rejects.toBeInstanceOf(QuotaCreationError);
    expect(client.createNewQuota).toHaveBeenCalled();
  });

  it("recupera la cuota existente aunque la vista previa ya muestre el siguiente período no disponible", async () => {
    const { service, client } = setup();
    client.previewNewQuota.mockResolvedValue(preview({ puede: false, motivo: "No hay tarifa para el siguiente año" }));
    client.createNewQuota.mockResolvedValue(preview({ puede: true, idempotente: true, idempotencyKey: "quota-key-1234567890" }));

    const result = await service.create(7, { id: 42 }, { idempotencyKey: "quota-key-1234567890" }, "corr-7");

    expect(result.idempotent).toBe(true);
    const createCall = client.createNewQuota.mock.calls[0][1] as Record<string, unknown>;
    expect(createCall.esperadoInicio).toBeUndefined();
  });

  it("mantiene la escritura deshabilitada por flag", async () => {
    const { service } = setup({ enabled: () => false });
    await expect(service.preview(7)).rejects.toMatchObject({ code: "FEATURE_DISABLED", status: 503 });
  });

  it("rechaza una clave de idempotencia inválida", async () => {
    const { service, client } = setup();
    await expect(service.create(7, { id: 42 }, { idempotencyKey: "short" }, "corr-6"))
      .rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(client.createNewQuota).not.toHaveBeenCalled();
  });
});
