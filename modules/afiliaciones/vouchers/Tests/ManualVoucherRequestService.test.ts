import { afterEach, describe, expect, it, vi } from "vitest";
import { AssociatesApiError } from "@/modules/afiliaciones/associates-integration/Clients/AssociatesApiError";
import type { AssociatesCreateResult } from "@/modules/afiliaciones/associates-integration/Clients/AssociatesApiClient";
import type { SieAssociateState } from "@/modules/afiliaciones/associates-integration/Models/AssociateIntegration";
import type { IVoucherRequestStore, VoucherTxScope } from "../Repositories/Interfaces/IVoucherRequestStore";
import {
  VoucherRequestError,
  type CreateVoucherRequestInput,
  type VoucherActiveSummary,
  type VoucherPersonSource,
  type VoucherReconcileSummary,
  type VoucherRequestRecord,
  type VoucherServiceSelection,
  type VoucherStatusPatch,
} from "../Models/VoucherRequest";
import { ManualVoucherRequestService, tariffCurrencyCandidates } from "../Services/ManualVoucherRequestService";

const person = (): VoucherPersonSource => ({
  personId: 5,
  documentType: "DNI",
  documentNumber: "70000001",
  institutionalCode: "12564",
  firstName: "Ana",
  paternalLastName: "Perez",
  maternalLastName: "Lopez",
  gender: "FEMALE",
  address: "Jr. Las Flores 123",
  phone: "999888777",
  email: "ana@example.com",
  affiliateType: "ACTIVE",
  billing: null,
});

function quota(concepto: "INSCRIPCION" | "CUOTA", anno: number, monto: number, estadoContable: "Pendiente" | "Facturado" | "EnVoucher", extra: Record<string, unknown> = {}) {
  return {
    concepto,
    numero: concepto === "INSCRIPCION" ? null : anno,
    monto,
    moneda: "S/" as const,
    anno,
    tipo: "Activo" as const,
    estadoContable,
    fechaPago: estadoContable === "Facturado" ? "2026-01-05" : "",
    fechaInicio: concepto === "INSCRIPCION" ? "" : `${anno}-01-01`,
    fechaFin: concepto === "INSCRIPCION" ? "" : `${anno}-12-31`,
    docGSer: estadoContable === "Facturado" ? "B001" : "",
    docGNro: estadoContable === "Facturado" ? "123" : "",
    ...extra,
  };
}

const state = (cuotas: ReturnType<typeof quota>[]): SieAssociateState => ({ status: true, cuotas });
const allowAllEligibility = { assertCanPay: async () => ({ canPayAdvance: true, blockingDebts: [], classifications: [], payableQuotas: [] }) };

class FakeStore implements IVoucherRequestStore {
  records: VoucherRequestRecord[] = [];
  applied: Array<{ services: VoucherServiceSelection[]; voucher: number | null; requestId: number }> = [];
  reconcileCalls = 0;
  private seq = 0;
  private locks = new Map<number, Promise<void>>();

  constructor(private readonly source: VoucherPersonSource | null = person(), private nextState: SieAssociateState | null = null) {}

  setNextState(next: SieAssociateState) { this.nextState = next; }

  async loadPerson(personId: number): Promise<VoucherPersonSource | null> {
    return this.source && this.source.personId === personId ? this.source : null;
  }

  async withPersonLock<T>(personId: number, fn: (scope: VoucherTxScope) => Promise<T>): Promise<T> {
    const previous = this.locks.get(personId) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => { release = resolve; });
    this.locks.set(personId, previous.then(() => current));
    await previous;
    try {
      return await fn(this.scope());
    } finally {
      release();
    }
  }

  private scope(): VoucherTxScope {
    return {
      listActiveByPerson: async () => this.records
        .filter((record) => ["PENDING", "PROCESSING", "GENERATED", "RETRYABLE", "UNCERTAIN"].includes(record.status))
        .map<VoucherActiveSummary>((record) => ({ id: record.id, status: record.status, operationNumber: record.operationNumber, voucher: record.voucher, services: record.services })),
      create: async (data) => {
        this.seq += 1;
        const now = new Date();
        const record: VoucherRequestRecord = {
          id: this.seq,
          personId: data.input.personId,
          applicationId: data.input.applicationId ?? null,
          status: "PROCESSING",
          operationNumber: data.operationNumber,
          payloadHash: data.payloadHash,
          requestPayload: data.requestPayload,
          tipoPago: data.input.tipoPago,
          totalAmount: data.totalAmount,
          currency: data.currency,
          services: data.services.map((line) => ({ concepto: line.concepto, anno: line.anno })),
          externalAssociateCode: null,
          ingreso: null,
          voucher: null,
          contable: null,
          cuotas: null,
          attempts: 1,
          lastAttemptAt: now,
          lastErrorHttpStatus: null,
          lastErrorCode: null,
          lastErrorMessage: null,
          lastErrorIdentifier: null,
          requestedByUserId: data.input.actorUserId,
          generatedAt: null,
          reconciledAt: null,
          createdAt: now,
          updatedAt: now,
        };
        this.records.push(record);
        return record;
      },
    };
  }

  async updateStatus(id: number, patch: VoucherStatusPatch): Promise<VoucherRequestRecord> {
    const record = this.records.find((item) => item.id === id)!;
    Object.assign(record, patch, { updatedAt: new Date() });
    return record;
  }
  async findById(id: number): Promise<VoucherRequestRecord | null> { return this.records.find((item) => item.id === id) ?? null; }
  async findByOperationNumber(operationNumber: string): Promise<VoucherRequestRecord | null> { return this.records.find((item) => item.operationNumber === operationNumber) ?? null; }
  async listByPerson(personId: number): Promise<VoucherRequestRecord[]> { return this.records.filter((item) => item.personId === personId); }
  async applyVoucherToQuotas(_personId: number, services: VoucherServiceSelection[], voucher: number | null, requestId: number): Promise<number> {
    this.applied.push({ services, voucher, requestId });
    return services.length;
  }
  async reconcileFromState(): Promise<VoucherReconcileSummary> {
    this.reconcileCalls += 1;
    return { updated: 2, facturado: 2, enVoucher: 0, pendiente: 0 };
  }
  async listReconcilable(limit: number): Promise<Array<{ id: number; personId: number }>> {
    return this.records
      .filter((record) => record.status === "GENERATED" && record.personId != null)
      .slice(0, limit)
      .map((record) => ({ id: record.id, personId: record.personId as number }));
  }
}

function client(options: { state?: SieAssociateState; result?: AssociatesCreateResult; fail?: () => AssociatesApiError } = {}) {
  const calls: unknown[] = [];
  return {
    calls,
    async getAssociateStateForQuotas() { return options.state ?? state([quota("CUOTA", 2024, 150, "Pendiente")]); },
    async createAssociate(payload: unknown) {
      calls.push(payload);
      if (options.fail) throw options.fail();
      return options.result ?? { externalAssociateCode: 12564, externalMessage: "Success", httpStatus: 200, voucher: 5001, ingreso: "EXISTENTE" };
    },
  };
}

const input = (overrides: Partial<CreateVoucherRequestInput> = {}): CreateVoucherRequestInput => ({ personId: 5, actorUserId: 9, tipoPago: 1, selection: [{ concepto: "CUOTA", anno: 2024 }], ...overrides });

describe("ManualVoucherRequestService", () => {
  it("genera un voucher PAGO_MANUAL sin comprobante y sin marcar la cuota pagada", async () => {
    const store = new FakeStore();
    const sie = client({ state: state([quota("CUOTA", 2024, 150, "Pendiente")]), result: { externalAssociateCode: 12564, externalMessage: "Success", httpStatus: 200, voucher: 5001, ingreso: "EXISTENTE" } });
    const service = new ManualVoucherRequestService({ eligibility: allowAllEligibility as never, store, client: sie, now: () => new Date("2026-12-07T15:00:00Z") });
    const result = await service.create(input(), "corr-1");
    expect(result.outcome).toBe("GENERATED");
    expect(result.request.status).toBe("GENERATED");
    expect(result.request.voucher).toBe(5001);
    expect(store.applied).toHaveLength(1);
    expect(store.applied[0].voucher).toBe(5001);
    const sent = sie.calls[0] as { Operacion: string; Pago: { NumeroOperacion: string; TipoPago: number; Fecha: string } };
    expect(sent.Operacion).toBe("PAGO_MANUAL");
    expect(sent.Pago.TipoPago).toBe(1);
    expect(sent.Pago.Fecha).toBe("2026-12-07");
  });

  it("bloquea un segundo voucher sobre la misma cuota (resultado ya generado)", async () => {
    const store = new FakeStore();
    const service = new ManualVoucherRequestService({ eligibility: allowAllEligibility as never, store, client: client({ state: state([quota("CUOTA", 2024, 150, "Pendiente")]) }) });
    await service.create(input(), "corr-1");
    await expect(service.create(input(), "corr-2")).rejects.toMatchObject({ code: "VOUCHER_IN_PROGRESS" });
  });

  it("serializa solicitudes concurrentes y permite solo una", async () => {
    const store = new FakeStore();
    const service = new ManualVoucherRequestService({ eligibility: allowAllEligibility as never, store, client: client({ state: state([quota("CUOTA", 2024, 150, "Pendiente")]) }) });
    const settled = await Promise.allSettled([service.create(input(), "a"), service.create(input(), "b")]);
    const fulfilled = settled.filter((item) => item.status === "fulfilled");
    const rejected = settled.filter((item) => item.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({ code: "VOUCHER_IN_PROGRESS" });
  });

  it("ante timeout mantiene la solicitud y reintenta con el mismo NumeroOperacion", async () => {
    const store = new FakeStore();
    let failing = true;
    const sie = {
      calls: [] as Array<{ Pago: { NumeroOperacion: string } }>,
      async getAssociateStateForQuotas() { return state([quota("CUOTA", 2024, 150, "Pendiente")]); },
      async createAssociate(payload: unknown) {
        this.calls.push(payload as { Pago: { NumeroOperacion: string } });
        if (failing) throw new AssociatesApiError("timeout", { retryable: true, operation: "CREATE_ASSOCIATE", kind: "TIMEOUT" });
        return { externalAssociateCode: 12564, externalMessage: "Success", httpStatus: 200, voucher: 7001 };
      },
    };
    const service = new ManualVoucherRequestService({ eligibility: allowAllEligibility as never, store, client: sie as never });
    const first = await service.create(input(), "corr");
    expect(first.outcome).toBe("RETRYABLE");
    const number = first.request.operationNumber;
    failing = false;
    const retried = await service.retry(first.request.id, 9);
    expect(retried.outcome).toBe("GENERATED");
    expect(retried.request.operationNumber).toBe(number);
    expect(sie.calls).toHaveLength(2);
    expect(sie.calls[0].Pago.NumeroOperacion).toBe(number);
    expect(sie.calls[1].Pago.NumeroOperacion).toBe(number);
  });

  it("bloquea cuotas que ya están en voucher o pagadas", async () => {
    const enVoucher = new ManualVoucherRequestService({ eligibility: allowAllEligibility as never, store: new FakeStore(), client: client({ state: state([quota("CUOTA", 2026, 150, "EnVoucher", { voucher: 4526 })]) }) });
    await expect(enVoucher.create(input({ selection: [{ concepto: "CUOTA", anno: 2026 }] }), "c")).rejects.toMatchObject({ code: "QUOTA_EN_VOUCHER" });
    const paid = new ManualVoucherRequestService({ eligibility: allowAllEligibility as never, store: new FakeStore(), client: client({ state: state([quota("CUOTA", 2025, 150, "Facturado")]) }) });
    await expect(paid.create(input({ selection: [{ concepto: "CUOTA", anno: 2025 }] }), "c")).rejects.toMatchObject({ code: "QUOTA_ALREADY_PAID" });
  });

  it("no permite saltar la cuota pendiente más antigua", async () => {
    const store = new FakeStore();
    const service = new ManualVoucherRequestService({ eligibility: allowAllEligibility as never, store, client: client({ state: state([quota("CUOTA", 2024, 150, "Pendiente"), quota("CUOTA", 2025, 150, "Pendiente")]) }) });
    await expect(service.create(input({ selection: [{ concepto: "CUOTA", anno: 2025 }] }), "c")).rejects.toMatchObject({ code: "OLDER_PENDING_QUOTA" });
  });

  it("permite seleccionar varias cuotas pendientes consecutivas", async () => {
    const store = new FakeStore();
    const service = new ManualVoucherRequestService({ eligibility: allowAllEligibility as never, store, client: client({ state: state([quota("CUOTA", 2024, 150, "Pendiente"), quota("CUOTA", 2025, 150, "Pendiente")]) }) });
    const result = await service.create(input({ selection: [{ concepto: "CUOTA", anno: 2024 }, { concepto: "CUOTA", anno: 2025 }] }), "c");
    expect(result.outcome).toBe("GENERATED");
  });

  it("admite cuotas en US$ sin conversión", async () => {
    const usdState: SieAssociateState = { status: true, cuotas: [{ concepto: "CUOTA", numero: 1, monto: 150, moneda: "US$", anno: 2026, tipo: "Activo", estadoContable: "Pendiente", fechaPago: "", fechaInicio: "2026-01-01", fechaFin: "2026-12-31", docGSer: "", docGNro: "" }] };
    const calls: Array<{ servicios: Array<{ moneda: string }> }> = [];
    const sie = {
      async getAssociateStateForQuotas() { return usdState; },
      async createAssociate(payload: unknown) { calls.push(payload as { servicios: Array<{ moneda: string }> }); return { externalAssociateCode: 1, externalMessage: "Success", httpStatus: 200, voucher: 9 }; },
    };
    const service = new ManualVoucherRequestService({ eligibility: allowAllEligibility as never, store: new FakeStore(), client: sie as never });
    const result = await service.create(input({ selection: [{ concepto: "CUOTA", anno: 2026 }] }), "c");
    expect(result.outcome).toBe("GENERATED");
    expect(calls[0].servicios[0].moneda).toBe("US$");
  });

  it("reconcilia EnVoucher a Facturado sin extender membresía", async () => {
    const store = new FakeStore();
    let currentState: SieAssociateState = state([quota("CUOTA", 2024, 150, "Pendiente")]);
    const sie = {
      async getAssociateStateForQuotas() { return currentState; },
      async createAssociate() { return { externalAssociateCode: 12564, externalMessage: "Success", httpStatus: 200, voucher: 5001 }; },
    };
    const service = new ManualVoucherRequestService({ eligibility: allowAllEligibility as never, store, client: sie as never });
    const created = await service.create(input(), "c");
    currentState = state([quota("CUOTA", 2024, 150, "Facturado")]);
    const reconciled = await service.reconcile(created.request.id, 9);
    expect(store.reconcileCalls).toBe(1);
    expect(reconciled.request.status).toBe("RECONCILED");
    expect(reconciled.outcome).toBe("GENERATED");
  });

  it("bloquea el voucher cuando la obligación ya está reservada por una pasarela", async () => {
    const store = new FakeStore();
    const reservations = { reserve: async () => ({ ok: false, conflicts: [{ concept: "CUOTA" as const, year: 2024, currency: "S/" }] }), release: async () => undefined, markUncertain: async () => undefined, markConfirmed: async () => undefined, listActiveGatewayOwnerRefs: async () => [] };
    const service = new ManualVoucherRequestService({ eligibility: allowAllEligibility as never, store, client: client({ state: state([quota("CUOTA", 2024, 150, "Pendiente")]) }), reservations });
    await expect(service.create(input(), "c")).rejects.toMatchObject({ code: "OBLIGATION_RESERVED" });
  });

  it("reconcilia periódicamente solicitudes GENERATED (EnVoucher → Facturado)", async () => {
    const store = new FakeStore();
    let currentState: SieAssociateState = state([quota("CUOTA", 2024, 150, "Pendiente")]);
    const sie = {
      async getAssociateStateForQuotas() { return currentState; },
      async createAssociate() { return { externalAssociateCode: 12564, externalMessage: "Success", httpStatus: 200, voucher: 5001 }; },
    };
    const service = new ManualVoucherRequestService({ eligibility: allowAllEligibility as never, store, client: sie as never });
    await service.create(input(), "c");
    currentState = state([quota("CUOTA", 2024, 150, "Facturado")]);
    const result = await service.reconcilePending(10);
    expect(result.processed).toBe(1);
    expect(result.reconciled).toBe(1);
  });

  it("rechaza adherentes para voucher manual", async () => {
    const store = new FakeStore();
    const service = new ManualVoucherRequestService({ eligibility: allowAllEligibility as never, store, client: client({ state: state([quota("CUOTA", 2026, 150, "Pendiente", { tipo: "Adherente" })]) }) });
    await expect(service.create(input({ selection: [{ concepto: "CUOTA", anno: 2026 }] }), "c")).rejects.toBeInstanceOf(VoucherRequestError);
  });

  it("emite PAGO_PASARELA con TipoPago 5 usando el contrato existente y sin duplicar reserva externa", async () => {
    const store = new FakeStore();
    const sie = client({ state: state([quota("CUOTA", 2027, 150, "Pendiente")]) });
    const reservations = { reserve: vi.fn(), release: vi.fn(), markUncertain: vi.fn(), markConfirmed: vi.fn(), listActiveGatewayOwnerRefs: vi.fn() };
    const service = new ManualVoucherRequestService({
      eligibility: allowAllEligibility as never,
      store,
      client: sie as never,
      reservations: reservations as never,
      hasActiveTariff: async () => true,
    });
    const result = await service.create(input({
      operation: "PAGO_PASARELA",
      operationNumber: "GQP-op-1234567890",
      tipoPago: 5,
      reservationHeldExternally: true,
      selection: [{ concepto: "CUOTA", anno: 2027 }],
    }), "corr-gateway");
    expect(result.outcome).toBe("GENERATED");
    expect(result.request.operationNumber).toBe("GQP-op-1234567890");
    expect(reservations.reserve).not.toHaveBeenCalled();
    const sent = sie.calls[0] as { Operacion: string; Pago: { NumeroOperacion: string; TipoPago: number } };
    expect(sent.Operacion).toBe("PAGO_PASARELA");
    expect(sent.Pago.TipoPago).toBe(5);
    expect(sent.Pago.NumeroOperacion).toBe("GQP-op-1234567890");
  });

  it("reutiliza el mismo NumeroOperacion al recuperar una solicitud pendiente sin crear duplicados", async () => {
    const store = new FakeStore();
    let failing = true;
    const calls: Array<{ Pago: { NumeroOperacion: string } }> = [];
    const sie = {
      async getAssociateStateForQuotas() { return state([quota("CUOTA", 2027, 150, "Pendiente")]); },
      async createAssociate(payload: unknown) {
        calls.push(payload as { Pago: { NumeroOperacion: string } });
        if (failing) throw new AssociatesApiError("timeout", { retryable: true, operation: "CREATE_ASSOCIATE", kind: "TIMEOUT" });
        return { externalAssociateCode: 12564, externalMessage: "Success", httpStatus: 200, voucher: 8101 };
      },
    };
    const service = new ManualVoucherRequestService({ eligibility: allowAllEligibility as never, store, client: sie as never });
    const first = await service.create(input({
      operation: "PAGO_PASARELA",
      operationNumber: "GQP-op-recovery-01",
      tipoPago: 5,
      reservationHeldExternally: true,
      selection: [{ concepto: "CUOTA", anno: 2027 }],
    }), "corr-1");
    expect(first.outcome).toBe("RETRYABLE");
    failing = false;
    const recovered = await service.create(input({
      operation: "PAGO_PASARELA",
      operationNumber: "GQP-op-recovery-01",
      tipoPago: 5,
      reservationHeldExternally: true,
      selection: [{ concepto: "CUOTA", anno: 2027 }],
    }), "corr-2");
    expect(recovered.outcome).toBe("GENERATED");
    expect(recovered.request.voucher).toBe(8101);
    expect(store.records).toHaveLength(1);
    expect(calls).toHaveLength(2);
    expect(calls[0].Pago.NumeroOperacion).toBe("GQP-op-recovery-01");
    expect(calls[1].Pago.NumeroOperacion).toBe("GQP-op-recovery-01");
  });

  afterEach(() => vi.unstubAllEnvs());

  it("consulta tarifas activas normalizando monedas PEN/USD y S//US$", () => {
    expect(tariffCurrencyCandidates("S/")).toEqual(["PEN", "S/"]);
    expect(tariffCurrencyCandidates("PEN")).toEqual(["PEN", "S/"]);
    expect(tariffCurrencyCandidates("US$")).toEqual(["USD", "US$"]);
  });

  it("bloquea preventivamente una anualidad sin tarifa oficial local sin consultar SIE", async () => {
    vi.stubEnv("QUOTA_READ_SOURCE", "POSTGRES");
    const store = new FakeStore();
    const sie = { getAssociateStateForQuotas: vi.fn(), createAssociate: vi.fn() };
    const service = new ManualVoucherRequestService({
      store,
      client: sie as never,
      obligations: { loadFromPostgres: async () => state([quota("CUOTA", 2027, 150, "Pendiente"), quota("CUOTA", 2028, 150, "Pendiente")]) } as never,
      hasActiveTariff: async (year) => year <= 2027,
    });
    await expect(service.assertInstitutionalQuotaSupport(5, [{ concepto: "CUOTA", anno: 2027 }, { concepto: "CUOTA", anno: 2028 }])).rejects.toMatchObject({ code: "SIE_TARIFF_UNAVAILABLE", status: 409 });
    expect(sie.getAssociateStateForQuotas).not.toHaveBeenCalled();
    await expect(service.assertInstitutionalQuotaSupport(5, [{ concepto: "CUOTA", anno: 2027 }])).resolves.toBeUndefined();
  });

  it("no bloquea la selección por cuotas históricas anteriores a 2010", async () => {
    const store = new FakeStore();
    const service = new ManualVoucherRequestService({
      eligibility: allowAllEligibility as never,
      store,
      client: client({ state: state([quota("CUOTA", 2009, 100, "Pendiente"), quota("CUOTA", 2026, 150, "Pendiente")]) }) as never,
    });
    const result = await service.create(input({ selection: [{ concepto: "CUOTA", anno: 2026 }] }), "c");
    expect(result.outcome).toBe("GENERATED");
  });
});
