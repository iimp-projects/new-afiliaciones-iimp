import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { AssociatesApiError } from "@/modules/afiliaciones/associates-integration/Clients/AssociatesApiError";
import { AssociatesApiClient } from "@/modules/afiliaciones/associates-integration/Clients/AssociatesApiClient";
import { AssociatesPayloadMapper, AssociatesPayloadValidationError, toSieDocumentType } from "@/modules/afiliaciones/associates-integration/Mappers/AssociatesPayloadMapper";
import { limaYmd } from "@/modules/afiliaciones/associates-integration/Services/AssociateIntegrationSnapshotBuilder";
import type { AssociatePaymentSnapshot, AssociateRequestPayloadSnapshot, SieAssociateState, SieAssociateStateQuota } from "@/modules/afiliaciones/associates-integration/Models/AssociateIntegration";
import { PrismaVoucherRequestStore } from "../Repositories/PrismaVoucherRequestStore";
import type { IVoucherRequestStore } from "../Repositories/Interfaces/IVoucherRequestStore";
import { FinancialObligationReservationService, type ReservationPort } from "@/modules/afiliaciones/payments/Reservations/FinancialObligationReservationService";
import { QuotaObligationStateService } from "@/modules/afiliaciones/quotas/Services/QuotaObligationStateService";
import { getQuotaReadSource } from "@/modules/afiliaciones/quotas/Config/QuotaSourceConfig";
import { QuotaAdvanceEligibilityError, QuotaAdvanceEligibilityService } from "@/modules/afiliaciones/quotas/Services/QuotaAdvanceEligibilityService";
import {
  VoucherRequestError,
  type CreateVoucherRequestInput,
  type VoucherActiveSummary,
  type VoucherBillingInput,
  type VoucherPaymentType,
  type VoucherPersonSource,
  type VoucherRequestRecord,
  type VoucherServiceLine,
  type VoucherServiceSelection,
} from "../Models/VoucherRequest";

type SieClient = Pick<AssociatesApiClient, "getAssociateStateForQuotas" | "createAssociate">;

type Dependencies = {
  store?: IVoucherRequestStore;
  client?: SieClient;
  mapper?: AssociatesPayloadMapper;
  reservations?: ReservationPort;
  obligations?: QuotaObligationStateService;
  eligibility?: Pick<QuotaAdvanceEligibilityService, "assertCanPay">;
  hasActiveTariff?: (year: number, currency: string) => Promise<boolean>;
  now?: () => Date;
};

export type VoucherPreview = {
  identity: {
    personId: number;
    fullName: string;
    documentType: string;
    documentNumber: string;
    institutionalCode: string | null;
    email: string | null;
    address: string | null;
    membershipType: "A" | "E";
  };
  pending: VoucherServiceLine[];
  activeRequest: VoucherActiveSummary | null;
  blocked: boolean;
};

export type VoucherOutcome = "GENERATED" | "RETRYABLE" | "UNCERTAIN" | "FAILED";

export type VoucherOperationResult = {
  request: VoucherRequestRecord;
  outcome: VoucherOutcome;
  reconciledQuotas: number;
};

const OPERATION_NUMBER_PATTERN = /^[A-Za-z0-9_-]{8,40}$/;

export class ManualVoucherRequestService {
  private readonly store: IVoucherRequestStore;
  private readonly mapper: AssociatesPayloadMapper;
  private readonly reservations: ReservationPort;
  private readonly obligations: QuotaObligationStateService;
  private readonly eligibility: Pick<QuotaAdvanceEligibilityService, "assertCanPay">;
  private readonly hasActiveTariff: (year: number, currency: string) => Promise<boolean>;
  private readonly now: () => Date;
  private clientOverride: SieClient | null;

  constructor(deps: Dependencies = {}) {
    this.store = deps.store ?? new PrismaVoucherRequestStore();
    this.mapper = deps.mapper ?? new AssociatesPayloadMapper();
    this.reservations = deps.reservations ?? new FinancialObligationReservationService();
    this.obligations = deps.obligations ?? new QuotaObligationStateService();
    this.eligibility = deps.eligibility ?? new QuotaAdvanceEligibilityService();
    this.hasActiveTariff = deps.hasActiveTariff ?? (async (year, currency) => {
      const count = await prisma.quotaTariff.count({ where: { year, currency: { in: tariffCurrencyCandidates(currency) }, status: "ACTIVE" } });
      return count > 0;
    });
    this.now = deps.now ?? (() => new Date());
    this.clientOverride = deps.client ?? null;
  }

  async list(personId: number): Promise<VoucherRequestRecord[]> {
    return this.store.listByPerson(personId);
  }

  async preview(personId: number): Promise<VoucherPreview> {
    const person = await this.requirePerson(personId);
    const state = await this.loadObligationState(person);
    let type: "A" | "E" = "A";
    try {
      type = this.resolveMembership(state).type;
    } catch (error) {
      // La vista previa informa; el bloqueo efectivo ocurre en create().
      if (error instanceof VoucherRequestError && error.code === "NOT_ASSOCIATE") throw error;
    }
    const pending = pendingLines(state);
    const active = (await this.store.listByPerson(personId)).find((request) => isBlocking(request.status));
    return {
      identity: {
        personId: person.personId,
        fullName: fullName(person),
        documentType: person.documentType,
        documentNumber: person.documentNumber,
        institutionalCode: person.institutionalCode,
        email: person.email,
        address: person.address,
        membershipType: type,
      },
      pending,
      activeRequest: active ? { id: active.id, status: active.status, operationNumber: active.operationNumber, voucher: active.voucher, services: active.services } : null,
      blocked: Boolean(active),
    };
  }

  /**
   * Verificación previa read-only contra el estado institucional existente.
   * Evita iniciar un cobro nuevo cuando el SIE ya no reconoce la anualidad
   * solicitada (por ejemplo, ausencia de tarifa oficial del ejercicio).
   */
  async assertInstitutionalQuotaSupport(personId: number, rawSelection: VoucherServiceSelection[]): Promise<void> {
    const selection = normalizeSelection(rawSelection);
    const person = await this.requirePerson(personId);
    const state = await this.loadObligationState(person);
    if (state.status !== true) throw new VoucherRequestError("El documento no figura como asociado en el SIE.", "NOT_ASSOCIATE", 409);
    this.resolveMembership(state);
    this.validateSelection(state, selection);
    for (const item of selection) {
      const quota = state.cuotas.find((candidate) => candidate.concepto === item.concepto && candidate.anno === item.anno);
      if (item.concepto === "CUOTA") {
        const currency = quota?.moneda ?? "S/";
        const hasOfficialTariff = await this.hasActiveTariff(item.anno, currency).catch(() => false);
        if (!hasOfficialTariff) {
          throw new VoucherRequestError(
            `El SIE no tiene tarifa oficial disponible para la cuota ${item.anno}; el pago no puede procesarse hasta que se publique la tarifa institucional.`,
            "SIE_TARIFF_UNAVAILABLE",
            409,
          );
        }
      }
      if (quota?.estadoContable === "EnVoucher") throw new VoucherRequestError(`La ${item.concepto} ${item.anno} ya está en voucher: Facturación emite su comprobante.`, "QUOTA_EN_VOUCHER", 409);
      if (quota?.estadoContable === "Facturado") throw new VoucherRequestError(`La ${item.concepto} ${item.anno} ya está pagada.`, "QUOTA_ALREADY_PAID", 409);
    }
  }

  async create(input: CreateVoucherRequestInput, correlationId: string): Promise<VoucherOperationResult> {
    const operation = input.operation ?? "PAGO_MANUAL";
    if (input.tipoPago !== 1 && input.tipoPago !== 2 && input.tipoPago !== 3 && input.tipoPago !== 4 && input.tipoPago !== 5) {
      throw new VoucherRequestError("El medio de pago no es válido para la operación institucional.", "INVALID_INPUT", 400);
    }
    if (operation === "PAGO_MANUAL" && input.tipoPago === 5) throw new VoucherRequestError("PAGO_MANUAL no admite tarjeta de crédito (TipoPago 5).", "INVALID_INPUT", 400);
    if (operation === "PAGO_PASARELA" && input.tipoPago !== 5) throw new VoucherRequestError("PAGO_PASARELA requiere TipoPago 5.", "INVALID_INPUT", 400);
    const selection = normalizeSelection(input.selection);

    const requestedOperationNumber = input.operationNumber?.trim();
    if (requestedOperationNumber !== undefined && !OPERATION_NUMBER_PATTERN.test(requestedOperationNumber)) {
      throw new VoucherRequestError("El número de operación institucional no es válido.", "INVALID_INPUT", 400);
    }
    if (requestedOperationNumber) {
      const existing = await this.store.findByOperationNumber(requestedOperationNumber);
      if (existing) {
        if (existing.personId !== input.personId) throw new VoucherRequestError("El número de operación pertenece a otro asociado.", "INVALID_INPUT", 409);
        return this.resumeExisting(existing, input.actorUserId);
      }
    }

    const person = await this.requirePerson(input.personId);
    const state = await this.loadObligationState(person);
    const { type } = this.resolveMembership(state);

    const lines = this.validateSelection(state, selection);
    await this.assertAdvancePaymentEligibility(person.personId, lines.map((line) => line.anno));
    const currency = lines[0].moneda;
    if (lines.some((line) => line.moneda !== currency)) throw new VoucherRequestError("No se pueden mezclar monedas en una misma solicitud.", "CURRENCY_MISMATCH", 409);

    const totalMinor = lines.reduce((acc, line) => acc + Math.round(line.monto * 100), 0);
    if (totalMinor <= 0) throw new VoucherRequestError("La selección no tiene importe por cobrar.", "INVALID_INPUT", 400);

    const operationNumber = requestedOperationNumber ?? buildOperationNumber();
    const billing = resolveBilling(person, input.billing);
    const payload = this.buildPayload(person, type, lines, operation, input.tipoPago, operationNumber, billing);
    const mapped = this.mapPayload(payload);
    const payloadHash = createHash("sha256").update(JSON.stringify(mapped)).digest("hex");

    // Exclusión mutua pasarela ↔ voucher sobre la identidad documental de la obligación.
    // Los pagos consolidados ya mantienen su propia reserva (PAYMENT) y la
    // transfieren a cobertura; en ese caso no se duplica la reserva.
    if (!input.reservationHeldExternally) {
      let reservation;
      try {
        reservation = await this.reservations.reserve({
          documentType: person.documentType,
          documentNumber: person.documentNumber,
          personId: person.personId,
          obligations: lines.map((line) => ({ concept: line.concepto, year: line.anno, currency: line.moneda })),
          kind: "MANUAL_VOUCHER",
          ownerType: "VOUCHER_REQUEST",
          ownerRef: operationNumber,
        });
      } catch {
        throw new VoucherRequestError("No se pudo verificar la disponibilidad de la cuota. Intente nuevamente.", "RESERVATION_UNAVAILABLE", 503);
      }
      if (!reservation.ok) {
        throw new VoucherRequestError("Una cuota seleccionada ya está reservada por un pago u otro voucher en curso.", "OBLIGATION_RESERVED", 409);
      }
    }

    let record: VoucherRequestRecord;
    try {
      ({ record } = await this.store.withPersonLock(input.personId, async (scope) => {
        const active = await scope.listActiveByPerson();
        const conflict = active.find((request) => request.services.some((service) => selection.some((item) => sameService(service, item))));
        if (conflict) {
          throw new VoucherRequestError(
            `Ya existe una solicitud de voucher en curso para una cuota seleccionada (${conflict.operationNumber}).`,
            "VOUCHER_IN_PROGRESS",
            409,
          );
        }
        const created = await scope.create({
          input,
          operationNumber,
          payloadHash,
          requestPayload: mapped,
          services: lines.map((line) => ({ concepto: line.concepto, anno: line.anno, moneda: line.moneda, monto: line.monto.toFixed(2) })),
          totalAmount: (totalMinor / 100).toFixed(2),
          currency,
        });
        return { record: created };
      }));
    } catch (error) {
      if (!input.reservationHeldExternally) await this.reservations.release("VOUCHER_REQUEST", operationNumber);
      throw error;
    }

    void correlationId;
    return this.dispatch(person, record, selection);
  }

  private async resumeExisting(record: VoucherRequestRecord, actorUserId: number): Promise<VoucherOperationResult> {
    if (record.status === "GENERATED" || record.status === "RECONCILED") {
      return { request: record, outcome: "GENERATED", reconciledQuotas: 0 };
    }
    if (record.status === "RETRYABLE" || record.status === "UNCERTAIN") return this.retry(record.id, actorUserId);
    if (record.status === "FAILED" && /tarifa oficial/i.test(record.lastErrorMessage ?? "")) return this.retry(record.id, actorUserId);
    if (record.status === "FAILED") return { request: record, outcome: "FAILED", reconciledQuotas: 0 };
    throw new VoucherRequestError(
      `Ya existe una solicitud de voucher en curso para el número de operación ${record.operationNumber}.`,
      "VOUCHER_IN_PROGRESS",
      409,
    );
  }

  /** Reintenta una solicitud RETRYABLE/UNCERTAIN reutilizando el mismo número de operación. */
  async retry(requestId: number, actorUserId: number): Promise<VoucherOperationResult> {
    const record = await this.requireRequest(requestId);
    const retryableTariffRestriction = record.status === "FAILED" && /tarifa oficial/i.test(record.lastErrorMessage ?? "");
    if (record.status !== "RETRYABLE" && record.status !== "UNCERTAIN" && !retryableTariffRestriction) {
      throw new VoucherRequestError("Solo se puede reintentar una solicitud pendiente o incierta.", "INVALID_INPUT", 409);
    }
    if (!record.personId) throw new VoucherRequestError("La solicitud no tiene asociado vinculado.", "PERSON_NOT_FOUND", 409);
    const person = await this.requirePerson(record.personId);
    await this.assertAdvancePaymentEligibility(person.personId, record.services.map((item) => item.anno));
    const updated = await this.store.updateStatus(record.id, { status: "PROCESSING", attempts: record.attempts + 1, lastAttemptAt: this.now() });
    void actorUserId;
    return this.dispatch(person, updated, record.services);
  }

  /**
   * Reconciliación manual: consulta GET /asociados/estado y refleja el estado contable
   * en las cuotas locales. No extiende membresía ni emite comprobantes.
   */
  async reconcile(requestId: number, actorUserId: number): Promise<VoucherOperationResult> {
    const record = await this.requireRequest(requestId);
    if (!record.personId) throw new VoucherRequestError("La solicitud no tiene asociado vinculado.", "PERSON_NOT_FOUND", 409);
    const person = await this.requirePerson(record.personId);
    const state = await this.loadSieState(person);
    const reconciled = await this.store.reconcileFromState(person.personId, state);
    void actorUserId;

    const statuses = selectionStatuses(record.services, state);
    let status: VoucherRequestRecord["status"] = record.status;
    let voucher = record.voucher;
    if (statuses.length > 0 && statuses.every((value) => value === "Facturado")) status = "RECONCILED";
    else if (statuses.some((value) => value === "EnVoucher")) status = "GENERATED";
    else if (record.status === "UNCERTAIN" || record.status === "RETRYABLE") status = "RETRYABLE";

    const stateVoucher = matchingVoucher(record.services, state);
    if (stateVoucher != null) voucher = stateVoucher;

    const updated = await this.store.updateStatus(record.id, {
      status,
      voucher,
      ...(status === "RECONCILED" ? { reconciledAt: this.now() } : {}),
      lastErrorHttpStatus: null,
      lastErrorCode: null,
      lastErrorMessage: null,
      lastErrorIdentifier: null,
    });
    if (status === "RECONCILED") await this.reservations.markConfirmed("VOUCHER_REQUEST", record.operationNumber);
    return { request: updated, outcome: toOutcome(status), reconciledQuotas: reconciled.updated };
  }

  /**
   * Reconciliación periódica: recorre solicitudes GENERATED y refleja el paso
   * EnVoucher → Facturado. Idempotente: no emite pagos ni comprobantes y no
   * relanza notificaciones; las solicitudes ya reconciliadas no se reintentan.
   */
  async reconcilePending(limit = 50): Promise<{ processed: number; reconciled: number; failed: number }> {
    const items = await this.store.listReconcilable(limit);
    let reconciled = 0;
    let failed = 0;
    for (const item of items) {
      try {
        const result = await this.reconcile(item.id, 0);
        if (result.request.status === "RECONCILED") reconciled += 1;
      } catch {
        failed += 1;
      }
    }
    return { processed: items.length, reconciled, failed };
  }

  // ---------------------------------------------------------------------------

  private async dispatch(person: VoucherPersonSource, record: VoucherRequestRecord, selection: VoucherServiceSelection[]): Promise<VoucherOperationResult> {
    const payload = this.mapPayload(record.requestPayload as AssociateRequestPayloadSnapshot);
    try {
      const result = await this.client().createAssociate(payload);
      const generatedAt = this.now();
      const updated = await this.store.updateStatus(record.id, {
        status: "GENERATED",
        voucher: result.voucher ?? null,
        ingreso: result.ingreso ?? null,
        externalAssociateCode: result.externalAssociateCode,
        contable: result.receipt ? (result.receipt as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
        cuotas: result.cuotas ? (result.cuotas as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
        generatedAt,
        lastErrorHttpStatus: null,
        lastErrorCode: null,
        lastErrorMessage: null,
        lastErrorIdentifier: null,
      });
      const reconciledQuotas = await this.store.applyVoucherToQuotas(person.personId, selectionFor(record, selection), result.voucher ?? null, record.id, generatedAt);
      return { request: updated, outcome: "GENERATED", reconciledQuotas };
    } catch (error) {
      return this.handleDispatchError(person, record, error);
    }
  }

  private async handleDispatchError(person: VoucherPersonSource, record: VoucherRequestRecord, error: unknown): Promise<VoucherOperationResult> {
    if (error instanceof AssociatesApiError) {
      const definitive = error.kind === "HTTP_400" || error.kind === "HTTP_403";
      const patch = {
        lastErrorHttpStatus: error.httpStatus ?? null,
        lastErrorCode: error.code ?? error.kind,
        lastErrorMessage: error.message,
        lastErrorIdentifier: error.identifier ?? null,
      };
      if (definitive) {
        await this.reservations.release("VOUCHER_REQUEST", record.operationNumber);
        const updated = await this.store.updateStatus(record.id, { status: "FAILED", ...patch });
        return { request: updated, outcome: "FAILED", reconciledQuotas: 0 };
      }
      // Resultado incierto: reconciliar antes de decidir reintento.
      const reconciled = await this.tryReconcileAfterUncertain(person, record);
      if (reconciled) return reconciled;
      await this.reservations.markUncertain("VOUCHER_REQUEST", record.operationNumber);
      const status = error.kind === "HTTP_409" || error.kind === "INVALID_RESPONSE" ? "UNCERTAIN" : "RETRYABLE";
      const updated = await this.store.updateStatus(record.id, { status, ...patch });
      return { request: updated, outcome: toOutcome(status), reconciledQuotas: 0 };
    }
    await this.reservations.markUncertain("VOUCHER_REQUEST", record.operationNumber);
    const updated = await this.store.updateStatus(record.id, {
      status: "RETRYABLE",
      lastErrorCode: error instanceof Error ? error.name : "UNKNOWN",
      lastErrorMessage: error instanceof Error ? error.message : "Resultado incierto.",
    });
    return { request: updated, outcome: "RETRYABLE", reconciledQuotas: 0 };
  }

  private async tryReconcileAfterUncertain(person: VoucherPersonSource, record: VoucherRequestRecord): Promise<VoucherOperationResult | null> {
    try {
      const state = await this.loadSieState(person);
      const statuses = selectionStatuses(record.services, state);
      if (!statuses.some((value) => value === "EnVoucher" || value === "Facturado")) return null;
      const generatedAt = this.now();
      const voucher = matchingVoucher(record.services, state);
      const status = statuses.every((value) => value === "Facturado") ? "RECONCILED" : "GENERATED";
      const updated = await this.store.updateStatus(record.id, {
        status,
        voucher,
        generatedAt,
        ...(status === "RECONCILED" ? { reconciledAt: generatedAt } : {}),
        lastErrorHttpStatus: null,
        lastErrorCode: null,
        lastErrorMessage: null,
        lastErrorIdentifier: null,
      });
      await this.store.applyVoucherToQuotas(person.personId, record.services, voucher, record.id, generatedAt);
      if (status === "RECONCILED") await this.reservations.markConfirmed("VOUCHER_REQUEST", record.operationNumber);
      return { request: updated, outcome: toOutcome(status), reconciledQuotas: statuses.length };
    } catch {
      return null;
    }
  }

  private validateSelection(state: SieAssociateState, selection: VoucherServiceSelection[]): VoucherServiceLine[] {
    if (state.status !== true) throw new VoucherRequestError("El documento no figura como asociado en el SIE.", "NOT_ASSOCIATE", 409);
    const lines: VoucherServiceLine[] = [];
    for (const item of selection) {
      const quota = state.cuotas.find((candidate) => candidate.concepto === item.concepto && candidate.anno === item.anno);
      if (!quota) throw new VoucherRequestError(`La cuota ${item.concepto} ${item.anno} no existe en el SIE.`, "INVALID_INPUT", 409);
      if (quota.estadoContable === "EnVoucher") throw new VoucherRequestError(`La ${item.concepto} ${item.anno} ya está en voucher: Facturación emite su comprobante.`, "QUOTA_EN_VOUCHER", 409);
      if (quota.estadoContable === "Facturado") throw new VoucherRequestError(`La ${item.concepto} ${item.anno} ya está pagada.`, "QUOTA_ALREADY_PAID", 409);
      lines.push({ concepto: item.concepto, anno: item.anno, moneda: quota.moneda === "US$" ? ("US$" as const) : ("S/" as const), monto: quota.monto });
    }
    // Regla institucional: no saltar cuotas pendientes (de la más antigua a la más reciente).
    // La morosidad histórica anterior a 2010 no bloquea la regularización desde 2010.
    const selectedCuotaYears = lines.filter((line) => line.concepto === "CUOTA" && line.anno >= 2010).map((line) => line.anno).sort((a, b) => a - b);
    if (selectedCuotaYears.length > 0) {
      const pendingYears = state.cuotas.filter((quota) => quota.concepto === "CUOTA" && quota.anno >= 2010 && quota.estadoContable === "Pendiente").map((quota) => quota.anno).sort((a, b) => a - b);
      const expected = pendingYears.slice(0, selectedCuotaYears.length);
      if (expected.length !== selectedCuotaYears.length || expected.some((year, index) => year !== selectedCuotaYears[index])) {
        throw new VoucherRequestError(`Debe solicitarse primero la cuota pendiente más antigua (${expected[0] ?? pendingYears[0] ?? "—"}).`, "OLDER_PENDING_QUOTA", 409);
      }
    }
    return lines;
  }

  private buildPayload(person: VoucherPersonSource, type: "A" | "E", lines: VoucherServiceLine[], operation: "PAGO_MANUAL" | "PAGO_PASARELA", tipoPago: VoucherPaymentType, operationNumber: string, billing: ReturnType<typeof resolveBilling>): AssociateRequestPayloadSnapshot {
    if (!person.firstName?.trim() || !person.paternalLastName?.trim()) throw new VoucherRequestError("Faltan nombres del asociado para generar el voucher.", "INCOMPLETE_IDENTITY", 422);
    if (!person.documentNumber?.trim()) throw new VoucherRequestError("Falta el documento del asociado.", "INCOMPLETE_IDENTITY", 422);
    const pago: AssociatePaymentSnapshot = { NumeroOperacion: operationNumber, TipoPago: tipoPago as AssociatePaymentSnapshot["TipoPago"], Fecha: limaYmd(this.now()) };
    return {
      Operacion: operation,
      Pago: pago,
      TipoDocumento: toSieDocumentType(person.documentType),
      NumDocumento: person.documentNumber,
      Tipo: type,
      Nombres: person.firstName,
      ApellidoPaterno: person.paternalLastName,
      ApellidoMaterno: person.maternalLastName ?? "",
      Direccion: person.address ?? billing.DirFacturacion,
      Telefono: person.phone ?? "",
      Email: person.email ?? billing.CorreoContactoFact ?? "",
      ...(person.gender === "MALE" ? { Sexo: "M" as const } : person.gender === "FEMALE" ? { Sexo: "F" as const } : {}),
      TipoFacturacion: billing.TipoFacturacion,
      TipDocFacturacion: billing.TipDocFacturacion,
      NumDocFacturacion: billing.NumDocFacturacion,
      ...(billing.RazonSocial ? { RazonSocial: billing.RazonSocial } : {}),
      ...(billing.ApellidoPaternoFact ? { ApellidoPaternoFact: billing.ApellidoPaternoFact } : {}),
      ...(billing.ApellidoMaternoFact ? { ApellidoMaternoFact: billing.ApellidoMaternoFact } : {}),
      ...(billing.NombresFact ? { NombresFact: billing.NombresFact } : {}),
      DirFacturacion: billing.DirFacturacion,
      ...(billing.NombreContactoFact ? { NombreContactoFact: billing.NombreContactoFact } : {}),
      ...(billing.CorreoContactoFact ? { CorreoContactoFact: billing.CorreoContactoFact } : {}),
      servicios: lines.map((line) => ({ concepto: line.concepto, anno: line.anno, moneda: line.moneda, monto: line.monto, cortesia: false })),
    };
  }

  private mapPayload(payload: unknown): AssociateRequestPayloadSnapshot {
    try {
      return this.mapper.map(payload as AssociateRequestPayloadSnapshot);
    } catch (error) {
      if (error instanceof AssociatesPayloadValidationError) throw new VoucherRequestError(error.message, "INCOMPLETE_IDENTITY", 422);
      throw error;
    }
  }

  private resolveMembership(state: SieAssociateState): { type: "A" | "E" } {
    if (state.status !== true) throw new VoucherRequestError("El documento no figura como asociado en el SIE.", "NOT_ASSOCIATE", 409);
    const tipos = new Set(state.cuotas.map((quota) => quota.tipo));
    if (tipos.has("Adherente")) throw new VoucherRequestError("El voucher manual no aplica a asociados adherentes.", "ADHERENTE_NOT_ALLOWED", 409);
    const blocked = ["Vitalicio", "Honorario", "Fallecido", "Renunciante", "Separado", "Anulado"];
    if (state.cuotas.some((quota) => blocked.includes(quota.tipo))) {
      throw new VoucherRequestError("El estado institucional del asociado no permite generar un voucher por la web.", "NOT_ELIGIBLE", 409);
    }
    if (tipos.has("Estudiante")) return { type: "E" };
    return { type: "A" };
  }

  private async requirePerson(personId: number): Promise<VoucherPersonSource> {
    if (!Number.isSafeInteger(personId) || personId < 1) throw new VoucherRequestError("Identificador de asociado inválido.", "INVALID_INPUT", 400);
    const person = await this.store.loadPerson(personId);
    if (!person) throw new VoucherRequestError("Asociado no encontrado.", "PERSON_NOT_FOUND", 404);
    return person;
  }

  private async requireRequest(requestId: number): Promise<VoucherRequestRecord> {
    if (!Number.isSafeInteger(requestId) || requestId < 1) throw new VoucherRequestError("Solicitud inválida.", "INVALID_INPUT", 400);
    const record = await this.store.findById(requestId);
    if (!record) throw new VoucherRequestError("Solicitud de voucher no encontrada.", "PERSON_NOT_FOUND", 404);
    return record;
  }

  private async assertAdvancePaymentEligibility(personId: number, targetYears: number[]): Promise<void> {
    try {
      await this.eligibility.assertCanPay(personId, targetYears, this.now());
    } catch (error) {
      if (error instanceof QuotaAdvanceEligibilityError) {
        throw new VoucherRequestError(error.message, error.code, error.status);
      }
      throw error;
    }
  }

  private async loadSieState(person: VoucherPersonSource): Promise<SieAssociateState> {
    return this.client().getAssociateStateForQuotas({ tipoDocumento: toSieDocumentType(person.documentType), numDocumento: person.documentNumber });
  }

  /**
   * Identificacion/consulta de obligaciones segun la fuente configurada:
   * PostgreSQL (local) o SIE. En PostgreSQL no se consulta SIE para conocer las
   * obligaciones; la emision del voucher sigue usando el contrato institucional.
   */
  private async loadObligationState(person: VoucherPersonSource): Promise<SieAssociateState> {
    if (getQuotaReadSource() === "POSTGRES") return this.obligations.loadFromPostgres(person);
    return this.loadSieState(person);
  }

  private client(): SieClient {
    return (this.clientOverride ??= new AssociatesApiClient());
  }
}

export function tariffCurrencyCandidates(currency: string): string[] {
  const normalized = currency.trim().toUpperCase();
  if (normalized === "PEN" || normalized === "S/") return ["PEN", "S/"];
  if (normalized === "USD" || normalized === "US$") return ["USD", "US$"];
  return [currency];
}

function normalizeSelection(selection: VoucherServiceSelection[]): VoucherServiceSelection[] {
  if (!Array.isArray(selection) || selection.length === 0) throw new VoucherRequestError("Seleccione al menos una cuota.", "INVALID_INPUT", 400);
  const seen = new Set<string>();
  return selection.map((item) => {
    if ((item.concepto !== "INSCRIPCION" && item.concepto !== "CUOTA") || !Number.isSafeInteger(item.anno) || item.anno < 2000 || item.anno > 9999) {
      throw new VoucherRequestError("La selección contiene una cuota inválida.", "INVALID_INPUT", 400);
    }
    const key = `${item.concepto}|${item.anno}`;
    if (seen.has(key)) throw new VoucherRequestError("La selección contiene cuotas repetidas.", "INVALID_INPUT", 400);
    seen.add(key);
    return { concepto: item.concepto, anno: item.anno };
  });
}

function pendingLines(state: SieAssociateState): VoucherServiceLine[] {
  if (state.status !== true) return [];
  const lines: VoucherServiceLine[] = state.cuotas
    .filter((quota) => quota.estadoContable === "Pendiente")
    .map((quota) => ({ concepto: quota.concepto, anno: quota.anno, moneda: quota.moneda === "US$" ? ("US$" as const) : ("S/" as const), monto: quota.monto }));
  return lines.sort((a, b) => a.anno - b.anno || a.concepto.localeCompare(b.concepto));
}

function selectionStatuses(selection: VoucherServiceSelection[], state: SieAssociateState): Array<SieAssociateStateQuota["estadoContable"]> {
  if (state.status !== true) return [];
  return selection
    .map((item) => state.cuotas.find((quota) => quota.concepto === item.concepto && quota.anno === item.anno)?.estadoContable)
    .filter((value): value is SieAssociateStateQuota["estadoContable"] => Boolean(value));
}

function matchingVoucher(selection: VoucherServiceSelection[], state: SieAssociateState): number | null {
  if (state.status !== true) return null;
  for (const item of selection) {
    const quota = state.cuotas.find((candidate) => candidate.concepto === item.concepto && candidate.anno === item.anno);
    if (quota?.voucher != null) return quota.voucher;
  }
  return null;
}

function selectionFor(record: VoucherRequestRecord, fallback: VoucherServiceSelection[]): VoucherServiceSelection[] {
  return record.services.length ? record.services : fallback;
}

function sameService(a: VoucherServiceSelection, b: VoucherServiceSelection): boolean {
  return a.concepto === b.concepto && a.anno === b.anno;
}

function isBlocking(status: VoucherRequestRecord["status"]): boolean {
  return status === "PENDING" || status === "PROCESSING" || status === "GENERATED" || status === "RETRYABLE" || status === "UNCERTAIN";
}

function toOutcome(status: VoucherRequestRecord["status"]): VoucherOutcome {
  if (status === "GENERATED" || status === "RECONCILED") return "GENERATED";
  if (status === "FAILED") return "FAILED";
  if (status === "UNCERTAIN") return "UNCERTAIN";
  return "RETRYABLE";
}

function buildOperationNumber(): string {
  return `OP-${randomUUID().replace(/-/g, "")}`.slice(0, 40);
}

function fullName(person: VoucherPersonSource): string {
  return [person.firstName, person.paternalLastName, person.maternalLastName].filter(Boolean).join(" ");
}

type ResolvedBilling = {
  TipoFacturacion: "01" | "03";
  TipDocFacturacion: "0" | "1" | "4" | "6" | "7";
  NumDocFacturacion: string;
  RazonSocial?: string;
  ApellidoPaternoFact?: string;
  ApellidoMaternoFact?: string;
  NombresFact?: string;
  DirFacturacion: string;
  NombreContactoFact?: string;
  CorreoContactoFact?: string;
};

function resolveBilling(person: VoucherPersonSource, override?: VoucherBillingInput): ResolvedBilling {
  const tipo = override?.tipoFacturacion ?? "03";
  const dir = override?.dirFacturacion?.trim() || person.billing?.billingAddress?.trim() || person.address?.trim() || "";
  if (!dir) throw new VoucherRequestError("Falta la dirección de facturación.", "INCOMPLETE_IDENTITY", 422);

  if (tipo === "01") {
    const tipDoc = override?.tipDocFacturacion ?? (person.billing?.receiptType === "FACTURA" && person.billing.documentType === "RUC" ? "6" : "6");
    const numDoc = override?.numDocFacturacion?.trim() || (person.billing?.documentType === "RUC" ? person.billing.taxId : "") || "";
    const razonSocial = override?.razonSocial?.trim() || (person.billing?.receiptType === "FACTURA" ? person.billing.businessName : "") || "";
    if (!numDoc || !razonSocial) throw new VoucherRequestError("La factura requiere RUC y razón social.", "INCOMPLETE_IDENTITY", 422);
    return { TipoFacturacion: "01", TipDocFacturacion: tipDoc, NumDocFacturacion: numDoc, RazonSocial: razonSocial, DirFacturacion: dir, ...(override?.nombreContactoFact ? { NombreContactoFact: override.nombreContactoFact } : {}), ...(override?.correoContactoFact ? { CorreoContactoFact: override.correoContactoFact } : {}) };
  }

  const tipDoc = override?.tipDocFacturacion ?? defaultPersonalDocumentCode(person);
  if (tipDoc === "6") throw new VoucherRequestError("Una boleta no admite RUC; use factura.", "INVALID_INPUT", 422);
  if (tipDoc === "0") {
    const razonSocial = override?.razonSocial?.trim() || "";
    const numDoc = override?.numDocFacturacion?.trim() || "";
    if (!razonSocial || !numDoc) throw new VoucherRequestError("La boleta de empresa extranjera requiere razón social y documento.", "INCOMPLETE_IDENTITY", 422);
    return { TipoFacturacion: "03", TipDocFacturacion: "0", NumDocFacturacion: numDoc, RazonSocial: razonSocial, DirFacturacion: dir };
  }
  const numDoc = override?.numDocFacturacion?.trim() || person.documentNumber;
  return {
    TipoFacturacion: "03",
    TipDocFacturacion: tipDoc,
    NumDocFacturacion: numDoc,
    ApellidoPaternoFact: override?.apellidoPaternoFact ?? person.paternalLastName,
    ApellidoMaternoFact: override?.apellidoMaternoFact ?? person.maternalLastName ?? "",
    NombresFact: override?.nombresFact ?? person.firstName,
    DirFacturacion: dir,
    ...(override?.nombreContactoFact ? { NombreContactoFact: override.nombreContactoFact } : {}),
    ...(override?.correoContactoFact ? { CorreoContactoFact: override.correoContactoFact } : person.email ? { CorreoContactoFact: person.email } : {}),
  };
}

function defaultPersonalDocumentCode(person: VoucherPersonSource): "1" | "4" | "7" {
  const code = toSieDocumentType(person.documentType);
  return code;
}
