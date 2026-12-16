import type { SieAssociateState } from "@/modules/afiliaciones/associates-integration/Models/AssociateIntegration";
import type {
  CreateVoucherRequestInput,
  VoucherActiveSummary,
  VoucherPersonSource,
  VoucherReconcileSummary,
  VoucherRequestRecord,
  VoucherServiceSelection,
  VoucherStatusPatch,
} from "../../Models/VoucherRequest";

/** Operaciones transaccionales bajo un lock por persona (previene vouchers concurrentes). */
export type VoucherTxScope = {
  listActiveByPerson(): Promise<VoucherActiveSummary[]>;
  create(input: {
    input: CreateVoucherRequestInput;
    operationNumber: string;
    payloadHash: string;
    requestPayload: unknown;
    services: Array<VoucherServiceSelection & { moneda: string; monto: string }>;
    totalAmount: string;
    currency: string;
  }): Promise<VoucherRequestRecord>;
};

export interface IVoucherRequestStore {
  loadPerson(personId: number): Promise<VoucherPersonSource | null>;
  /** Ejecuta `fn` dentro de una transacción serializada por persona. */
  withPersonLock<T>(personId: number, fn: (scope: VoucherTxScope) => Promise<T>): Promise<T>;
  updateStatus(id: number, patch: VoucherStatusPatch): Promise<VoucherRequestRecord>;
  findById(id: number): Promise<VoucherRequestRecord | null>;
  findByOperationNumber(operationNumber: string): Promise<VoucherRequestRecord | null>;
  listByPerson(personId: number): Promise<VoucherRequestRecord[]>;
  /** Marca localmente las cuotas seleccionadas como EN_VOUCHER (sin marcarlas pagadas). */
  applyVoucherToQuotas(personId: number, services: VoucherServiceSelection[], voucher: number | null, requestId: number, generatedAt: Date): Promise<number>;
  /** Reconciliación read-model: refleja el estado contable SIE en las cuotas locales. */
  reconcileFromState(personId: number, state: SieAssociateState): Promise<VoucherReconcileSummary>;
  /** Solicitudes en estado GENERATED aptas para reconciliación periódica. */
  listReconcilable(limit: number): Promise<Array<{ id: number; personId: number }>>;
}
