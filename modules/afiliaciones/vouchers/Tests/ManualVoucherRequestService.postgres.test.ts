import { afterEach, describe, expect, it, vi } from "vitest";
import { ManualVoucherRequestService } from "../Services/ManualVoucherRequestService";

const person = {
  personId: 7,
  documentType: "DNI",
  documentNumber: "12345678",
  institutionalCode: "00212",
  firstName: "Ana",
  paternalLastName: "Perez",
  maternalLastName: "Gomez",
  gender: null,
  address: "Av. Siempre 123",
  phone: null,
  email: "ana@example.com",
  affiliateType: "ACTIVE",
  billing: null,
};

const state = {
  status: true as const,
  cuotas: [
    {
      concepto: "CUOTA" as const,
      numero: 1,
      monto: 150,
      moneda: "S/" as const,
      anno: 2025,
      tipo: "Activo" as const,
      estadoContable: "Pendiente" as const,
      fechaPago: "",
      fechaInicio: "",
      fechaFin: "",
      docGSer: "",
      docGNro: "",
      voucher: null,
    },
  ],
};

function setup(overrides: Record<string, unknown> = {}) {
  const store = {
    loadPerson: vi.fn().mockResolvedValue(person),
    listByPerson: vi.fn().mockResolvedValue([]),
  };
  const obligations = {
    loadFromPostgres: vi.fn().mockResolvedValue(state),
    allSieBacked: vi.fn().mockResolvedValue(true),
    ...overrides,
  };
  const client = {
    getAssociateStateForQuotas: vi.fn().mockRejectedValue(new Error("SIE no debe consultarse con fuente POSTGRES")),
    createAssociate: vi.fn(),
  };
  const reservations = { reserve: vi.fn(), release: vi.fn(), markUncertain: vi.fn(), markConfirmed: vi.fn() };
  const service = new ManualVoucherRequestService({
    store: store as never,
    obligations: obligations as never,
    client: client as never,
    reservations: reservations as never,
    now: () => new Date("2026-01-01T00:00:00Z"),
  });
  return { service, store, obligations, client };
}

describe("ManualVoucherRequestService con QUOTA_READ_SOURCE=POSTGRES", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("consulta obligaciones desde PostgreSQL y no desde SIE", async () => {
    vi.stubEnv("QUOTA_READ_SOURCE", "POSTGRES");
    const { service, obligations, client } = setup();

    const preview = await service.preview(7);

    expect(obligations.loadFromPostgres).toHaveBeenCalledWith(expect.objectContaining({ personId: 7 }));
    expect(client.getAssociateStateForQuotas).not.toHaveBeenCalled();
    expect(preview.pending).toEqual([{ concepto: "CUOTA", anno: 2025, moneda: "S/", monto: 150 }]);
  });

  it("bloquea el voucher de una obligacion exclusivamente local antes de emitir", async () => {
    vi.stubEnv("QUOTA_READ_SOURCE", "POSTGRES");
    const { service, client } = setup({ allSieBacked: vi.fn().mockResolvedValue(false) });

    await expect(service.create(
      { personId: 7, actorUserId: 1, tipoPago: 1, selection: [{ concepto: "CUOTA", anno: 2025 }] },
      "corr",
    )).rejects.toMatchObject({ code: "LOCAL_VOUCHER_UNSUPPORTED", status: 409 });
    expect(client.createAssociate).not.toHaveBeenCalled();
  });
});
