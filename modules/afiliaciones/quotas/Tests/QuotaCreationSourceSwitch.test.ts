import { describe, expect, it, vi } from "vitest";
import { QuotaCreationError, QuotaCreationService } from "../Services/QuotaCreationService";
import { LocalQuotaCreationError } from "../Services/LocalQuotaCreationService";

const preview = {
  identity: {
    personId: 7,
    fullName: "Ana Perez",
    documentType: "DNI",
    documentNumber: "12345678",
    institutionalCode: "00212",
    categoryCode: "A",
    membershipType: "A",
  },
  preview: {
    inicio: "2027-01-01",
    fin: "2027-12-31",
    anio: 2027,
    importe: "150.00",
    moneda: "S/",
    tipo: "A",
    puede: true,
    motivo: null,
    ultimaFin: null,
    anticipada: false,
    lineas: 1,
    socioCodigo: "00212",
    idempotencyKey: null,
    idempotente: false,
  },
};

const result = {
  ...preview,
  idempotent: false,
  syncStatus: "SYNCED" as const,
  syncMessage: null,
  message: "La cuota fue registrada en la base de datos local.",
};

describe("QuotaCreationService source switch", () => {
  it("delega en la creacion local cuando la fuente es POSTGRES y no toca SIE", async () => {
    const local = { preview: vi.fn().mockResolvedValue(preview), create: vi.fn().mockResolvedValue(result) };
    const client = {
      previewNewQuota: vi.fn(),
      createNewQuota: vi.fn(),
      getAssociateState: vi.fn(),
      getAssociateStateForQuotas: vi.fn(),
    };
    const service = new QuotaCreationService({
      db: {} as never,
      client: client as never,
      local: local as never,
      enabled: () => true,
      source: () => "POSTGRES",
    });

    await expect(service.preview(7)).resolves.toBe(preview);
    await expect(service.create(7, { id: 42 }, { idempotencyKey: "local-key-1234567890" }, "corr")).resolves.toBe(result);

    expect(local.preview).toHaveBeenCalledWith(7);
    expect(local.create).toHaveBeenCalledWith(7, { id: 42 }, { idempotencyKey: "local-key-1234567890" }, "corr");
    expect(client.previewNewQuota).not.toHaveBeenCalled();
    expect(client.createNewQuota).not.toHaveBeenCalled();
  });

  it("mantiene el flujo SIE cuando la fuente es SIE", async () => {
    const local = { preview: vi.fn(), create: vi.fn() };
    const client = {
      previewNewQuota: vi.fn().mockResolvedValue(preview.preview),
      createNewQuota: vi.fn().mockResolvedValue({ ...preview.preview, idempotente: false }),
      getAssociateState: vi.fn(),
      getAssociateStateForQuotas: vi.fn(),
    };
    const db = {
      person: { findUnique: vi.fn().mockResolvedValue({
        id: 7,
        firstName: "Ana",
        paternalLastName: "Perez",
        maternalLastName: "Gomez",
        documentType: "DNI",
        documentNumber: "12345678",
        sieAssociateRecords: [{ externalCode: "00212", linkStatus: "LINKED", documentNumber: "12345678", sourceType: "A" }],
      }) },
      auditLog: { create: vi.fn() },
    };
    const sync = { run: vi.fn().mockResolvedValue({ report: { status: "SUCCEEDED" } }) };
    const service = new QuotaCreationService({
      db: db as never,
      client: client as never,
      sync: sync as never,
      local: local as never,
      enabled: () => true,
      source: () => "SIE",
    });

    await service.preview(7);
    expect(client.previewNewQuota).toHaveBeenCalledWith("00212");
    expect(local.preview).not.toHaveBeenCalled();
  });

  it("traduce los errores locales a errores de creacion de cuota", async () => {
    const local = {
      preview: vi.fn(),
      create: vi.fn().mockRejectedValue(new LocalQuotaCreationError("Duplicado", "DUPLICATE_QUOTA", 409)),
    };
    const service = new QuotaCreationService({
      db: {} as never,
      client: {} as never,
      local: local as never,
      enabled: () => true,
      source: () => "POSTGRES",
    });

    await expect(service.create(7, { id: 42 }, {}, "c")).rejects.toBeInstanceOf(QuotaCreationError);
    await expect(service.create(7, { id: 42 }, {}, "c")).rejects.toMatchObject({ code: "DUPLICATE_QUOTA", status: 409 });
  });
});
