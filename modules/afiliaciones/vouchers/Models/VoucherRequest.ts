import type { AssociateVoucherRequestStatus, Prisma } from "@prisma/client";
import type { AssociatePaymentSnapshot, SieAssociateOperation } from "@/modules/afiliaciones/associates-integration/Models/AssociateIntegration";

export type VoucherConcept = "INSCRIPCION" | "CUOTA";

/** Selección funcional de una cuota/concepto a incluir en el voucher. */
export type VoucherServiceSelection = { concepto: VoucherConcept; anno: number };

/** Línea con importe resuelto desde SIE. */
export type VoucherServiceLine = VoucherServiceSelection & { moneda: "S/" | "US$"; monto: number };

export type VoucherPaymentType = 1 | 2 | 3 | 4 | 5;

export type VoucherOperation = "PAGO_MANUAL" | "PAGO_PASARELA";

export type VoucherBillingInput = {
  tipoFacturacion?: "01" | "03";
  tipDocFacturacion?: "0" | "1" | "4" | "6" | "7";
  numDocFacturacion?: string;
  razonSocial?: string;
  apellidoPaternoFact?: string;
  apellidoMaternoFact?: string;
  nombresFact?: string;
  dirFacturacion?: string;
  nombreContactoFact?: string;
  correoContactoFact?: string;
};

export type CreateVoucherRequestInput = {
  personId: number;
  applicationId?: number | null;
  actorUserId: number;
  operation?: VoucherOperation;
  operationNumber?: string;
  /** El pago externo ya mantiene la reserva de obligaciones (p. ej. Payment/Reservation). */
  reservationHeldExternally?: boolean;
  tipoPago: VoucherPaymentType;
  selection: VoucherServiceSelection[];
  billing?: VoucherBillingInput;
};

/** Datos locales mínimos necesarios para construir el payload institucional. */
export type VoucherPersonSource = {
  personId: number;
  documentType: string;
  documentNumber: string;
  institutionalCode: string | null;
  firstName: string;
  paternalLastName: string;
  maternalLastName: string | null;
  gender: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  affiliateType: string | null;
  billing: {
    taxId: string;
    businessName: string;
    billingAddress: string | null;
    billingEmail: string | null;
    documentType: string | null;
    receiptType: string | null;
    billingContact: string | null;
  } | null;
};

export type VoucherActiveSummary = {
  id: number;
  status: AssociateVoucherRequestStatus;
  operationNumber: string;
  voucher: number | null;
  services: VoucherServiceSelection[];
};

export type VoucherRequestRecord = {
  id: number;
  personId: number | null;
  applicationId: number | null;
  status: AssociateVoucherRequestStatus;
  operationNumber: string;
  payloadHash: string;
  requestPayload: unknown;
  tipoPago: number;
  totalAmount: string;
  currency: string;
  services: VoucherServiceSelection[];
  externalAssociateCode: number | null;
  ingreso: string | null;
  voucher: number | null;
  contable: unknown;
  cuotas: unknown;
  attempts: number;
  lastAttemptAt: Date | null;
  lastErrorHttpStatus: number | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  lastErrorIdentifier: string | null;
  requestedByUserId: number | null;
  generatedAt: Date | null;
  reconciledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type VoucherStatusPatch = {
  status: AssociateVoucherRequestStatus;
  attempts?: number;
  lastAttemptAt?: Date | null;
  externalAssociateCode?: number | null;
  ingreso?: string | null;
  voucher?: number | null;
  contable?: Prisma.InputJsonValue | typeof Prisma.DbNull;
  cuotas?: Prisma.InputJsonValue | typeof Prisma.DbNull;
  lastErrorHttpStatus?: number | null;
  lastErrorCode?: string | null;
  lastErrorMessage?: string | null;
  lastErrorIdentifier?: string | null;
  generatedAt?: Date | null;
  reconciledAt?: Date | null;
};

export type VoucherReconcileSummary = {
  updated: number;
  facturado: number;
  enVoucher: number;
  pendiente: number;
};

/** El payload que se envía al SIE se persiste normalizado por AssociatesPayloadMapper. */
export type VoucherPayload = {
  Operacion: Extract<SieAssociateOperation, "PAGO_MANUAL" | "PAGO_PASARELA">;
  Pago: AssociatePaymentSnapshot;
} & Record<string, unknown>;

export type VoucherErrorCode =
  | "INVALID_INPUT"
  | "NOT_ASSOCIATE"
  | "PERSON_NOT_FOUND"
  | "INCOMPLETE_IDENTITY"
  | "NOT_ELIGIBLE"
  | "ADHERENTE_NOT_ALLOWED"
  | "QUOTA_EN_VOUCHER"
  | "QUOTA_ALREADY_PAID"
  | "OLDER_PENDING_QUOTA"
  | "CURRENCY_MISMATCH"
  | "VOUCHER_IN_PROGRESS"
  | "OBLIGATION_RESERVED"
  | "RESERVATION_UNAVAILABLE"
  | "LOCAL_VOUCHER_UNSUPPORTED"
  | "SIE_TARIFF_UNAVAILABLE"
  | "ADVANCE_PAYMENT_BLOCKED"
  | "ADVANCE_PAYMENT_SEQUENCE_INVALID"
  | "SIE_UNAVAILABLE"
  | "SIE_REJECTED"
  | "SIE_UNCERTAIN"
  | "TOO_MANY_REQUESTS"
  | "FORBIDDEN";

export class VoucherRequestError extends Error {
  constructor(
    message: string,
    readonly code: VoucherErrorCode,
    readonly status: 400 | 403 | 404 | 409 | 422 | 429 | 502 | 503,
  ) {
    super(message);
    this.name = "VoucherRequestError";
  }
}

export const BLOCKING_VOUCHER_STATUSES: ReadonlyArray<AssociateVoucherRequestStatus> = [
  "PENDING",
  "PROCESSING",
  "GENERATED",
  "RETRYABLE",
  "UNCERTAIN",
];
