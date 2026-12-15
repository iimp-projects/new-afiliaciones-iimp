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
  phone: "999999999",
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
  const record = (overridesRecord: Record<string, unknown> = {}) => ({
    id: 1,
    personId: 7,
    applicationId: null,
    status: "PROCESSING",
    operationNumber: "OP-VOUCHER-0000000000000001",
    payloadHash: "hash",
    requestPayload: {},
    tipoPago: 1,
    totalAmount: "150.00",
    currency: "S/",
    services: [{ concepto: "CUOTA", anno: 2025 }],
    externalAssociateCode: null,
    ingreso: null,
    voucher: null,
    contable: null,
    cuotas: null,
    attempts: 1,
    lastAttemptAt: null,
    lastErrorHttpStatus: null,
    lastErrorCode: null,
    lastErrorMessage: null,
    lastErrorIdentifier: null,
    requestedByUserId: 1,
    generatedAt: null,
    reconciledAt: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overridesRecord,
  });
  const store = {
    loadPerson: vi.fn().mockResolvedValue(person),
    listByPerson: vi.fn().mockResolvedValue([]),
    withPersonLock: vi.fn(async (_personId: number, fn: (scope: unknown) => Promise<unknown>) => fn({
      listActiveByPerson: vi.fn().mockResolvedValue([]),
      create: vi.fn(async (data: { operationNumber: string; input: { tipoPago: number }; requestPayload: unknown; services: unknown; totalAmount: string; currency: string }) => record({
        operationNumber: data.operationNumber,
        tipoPago: data.input.tipoPago,
        requestPayload: data.requestPayload,
        services: data.services,
        totalAmount: data.totalAmount,
        currency: data.currency,
      })),
    })),
    updateStatus: vi.fn(async (_id: number, patch: Record<string, unknown>) => record({ status: patch.status ?? "GENERATED", ...patch })),
    applyVoucherToQuotas: vi.fn().mockResolvedValue(1),
  };
  const obligations = {
    loadFromPostgres: vi.fn().mockResolvedValue(state),
    allSieBacked: vi.fn().mockResolvedValue(false),
    ...overrides,
  };
  const client = {
    getAssociateStateForQuotas: vi.fn().mockRejectedValue(new Error("SIE no debe consultarse con fuente POSTGRES")),
    createAssociate: vi.fn().mockResolvedValue({ externalAssociateCode: 212, externalMessage: "OK", httpStatus: 200, voucher: 777001 }),
  };
  const reservations = {
    reserve: vi.fn().mockResolvedValue({ ok: true, conflicts: [] }),
    release: vi.fn(),
    markUncertain: vi.fn(),
    markConfirmed: vi.fn(),
  };
  const eligibility = { assertCanPay: vi.fn().mockResolvedValue({ canPayAdvance: true, blockingDebts: [] }) };
  const service = new ManualVoucherRequestService({
    store: store as never,
    obligations: obligations as never,
    client: client as never,
    reservations: reservations as never,
    eligibility: eligibility as never,
    now: () => new Date("2026-01-01T00:00:00Z"),
  });
  return { service, store, obligations, client, reservations };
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

  it("emite el voucher institucional existente para una obligacion local sin bloqueo interno", async () => {
    vi.stubEnv("QUOTA_READ_SOURCE", "POSTGRES");
    const { service, client } = setup({ allSieBacked: vi.fn().mockResolvedValue(false) });

    const result = await service.create(
      { personId: 7, actorUserId: 1, tipoPago: 1, selection: [{ concepto: "CUOTA", anno: 2025 }] },
      "corr",
    );

    expect(result.outcome).toBe("GENERATED");
    expect(result.request.voucher).toBe(777001);
    expect(client.createAssociate).toHaveBeenCalledTimes(1);
    const payload = client.createAssociate.mock.calls[0][0] as { Operacion: string; servicios: Array<{ concepto: string; anno: number; monto: number }> };
    expect(payload.Operacion).toBe("PAGO_MANUAL");
    expect(payload.servicios).toEqual([expect.objectContaining({ concepto: "CUOTA", anno: 2025, monto: 150 })]);
  });
});
