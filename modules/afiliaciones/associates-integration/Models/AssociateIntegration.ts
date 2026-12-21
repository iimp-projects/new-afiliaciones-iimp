import type { AssociateIntegrationAttemptResult, AssociateIntegrationStatus, AssociateIntegrationTrigger, Prisma } from "@prisma/client";

export type AssociateServiceSnapshot = {
  concepto: "INSCRIPCION" | "CUOTA";
  anno: number;
  moneda: "S/" | "US$";
  monto: number;
  cortesia: boolean;
};

/** Exact read-only contract returned by GET /asociados/estado. */
export type SieAssociateStateQuota = {
  concepto: "INSCRIPCION" | "CUOTA";
  numero: number | null;
  monto: number;
  moneda: "S/" | "US$";
  anno: number;
  tipo: "Activo" | "Estudiante" | "Adherente" | "Vitalicio" | "Honorario" | "Fallecido" | "Renunciante" | "Separado" | "Anulado";
  estadoContable: "Facturado" | "Pendiente" | "EnVoucher";
  fechaPago: string;
  fechaInicio: string;
  fechaFin: string;
  docGSer: string;
  docGNro: string;
  /** Número de voucher cuando estadoContable = EnVoucher. */
  voucher?: number | null;
  provider?: string | null;
};

export type SieAssociateState =
  | { status: false; message: string }
  | { status: true; cuotas: SieAssociateStateQuota[]; codigo?: number | null };

export type SieAssociateStateRequest = {
  tipoDocumento: "1" | "4" | "7";
  numDocumento: string;
};

/** Contract 03-12-2026: discriminates what POST /asociados is asked to produce. */
export type SieAssociateOperation = "PAGO_PASARELA" | "PAGO_MANUAL";

/** Institutional payment method codes. 5 is only valid with PAGO_PASARELA. */
export type SiePaymentType = 1 | 2 | 3 | 4 | 5;

/** Archivo opcional del comprobante de pago (11-12-2026): PDF/JPG/PNG hasta 5 MB. */
export type AssociatePaymentProofSnapshot = {
  NombreArchivo: string;
  ContenidoBase64: string;
};

/** Obligatorio en el contrato cuando el importe total es mayor a cero. */
export type AssociatePaymentSnapshot = {
  NumeroOperacion: string;
  TipoPago: SiePaymentType;
  /** AAAA-MM-DD, no puede ser futura. */
  Fecha: string;
  /** Opcional; con PAGO_MANUAL se adjunta al correo de Facturación. */
  Comprobante?: AssociatePaymentProofSnapshot;
  /** URL completa del archivo subido por la persona para que SIE pueda abrirlo. */
  pdfReference?: string;
};

/** Immutable payload-shaped data. It intentionally excludes credentials and tokens. */
export type AssociateRequestPayloadSnapshot = {
  /** Presente solo cuando hay cobro (total > 0). */
  Operacion?: SieAssociateOperation;
  /** Presente solo cuando hay cobro (total > 0). */
  Pago?: AssociatePaymentSnapshot;
  TipoDocumento: "1" | "4" | "7";
  NumDocumento: string;
  Tipo: "A" | "E";
  Nombres: string;
  ApellidoPaterno: string;
  ApellidoMaterno: string;
  Direccion: string;
  Telefono: string;
  Email: string;
  FechaNacimiento?: string;
  Sexo?: "M" | "F";
  TipoFacturacion?: "01" | "03";
  TipDocFacturacion?: "0" | "1" | "4" | "6" | "7";
  NumDocFacturacion?: string;
  RazonSocial?: string;
  ApellidoPaternoFact?: string;
  ApellidoMaternoFact?: string;
  NombresFact?: string;
  DirFacturacion?: string;
  NombreContactoFact?: string;
  CorreoContactoFact?: string;
  servicios: AssociateServiceSnapshot[];
};

/** Normalized institutional response for a successful POST /asociados. */
export type SieAssociateReceipt = {
  type?: string;
  serie?: string;
  number?: string;
  pdfReference?: string;
};

export type SieAssociateCuotaResult = {
  concepto: "INSCRIPCION" | "CUOTA";
  anno: number;
  monto: number;
  moneda: string;
  fechaInicio?: string;
  fechaFin?: string;
};

/** Resultado de un POST /asociados listo para persistirse en la integración. */
export type AssociateIntegrationSyncResult = {
  externalAssociateCode: number;
  externalMessage?: string;
  operation?: SieAssociateOperation | null;
  ingreso?: string;
  codigoAnterior?: number | null;
  voucher?: number | null;
  receipt?: SieAssociateReceipt;
  cuotas?: SieAssociateCuotaResult[];
};

export type AssociateIntegrationRecord = {
  id: number;
  applicationId: number;
  trigger: AssociateIntegrationTrigger;
  status: AssociateIntegrationStatus;
  requestPayloadSnapshot: AssociateRequestPayloadSnapshot;
  operation?: SieAssociateOperation | null;
  ingreso?: string | null;
  externalAssociateCode: number | null;
  externalCodigoAnterior?: number | null;
  externalVoucher?: number | null;
  externalCuotas?: Prisma.JsonValue | null;
  externalMessage: string | null;
  attempts: number;
  lastAttemptAt: Date | null;
  syncedAt: Date | null;
  lastErrorHttpStatus: number | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  lastErrorIdentifier: string | null;
  lastErrorDetails: Prisma.JsonValue | null;
  externalReceiptType: string | null;
  externalReceiptSerie: string | null;
  externalReceiptNumber: string | null;
  externalReceiptPdfReference: string | null;
  createdAt: Date;
  updatedAt: Date;
};

/** Sanitized transport outcome. It deliberately contains neither payload nor credentials. */
export type AssociateIntegrationAttemptRecord = {
  id: number;
  integrationId: number;
  attemptNumber: number;
  startedAt: Date;
  finishedAt: Date | null;
  result: AssociateIntegrationAttemptResult | null;
  httpStatus: number | null;
  errorCode: string | null;
  message: string | null;
  errorIdentifier: string | null;
  errorDetails: Prisma.JsonValue | null;
  externalAssociateCode: number | null;
  externalMessage: string | null;
  durationMs: number | null;
};

export type AssociateIntegrationAttemptOutcome = {
  result: AssociateIntegrationAttemptResult;
  httpStatus?: number;
  errorCode?: string;
  message?: string;
  errorIdentifier?: string;
  errorDetails?: Prisma.InputJsonValue;
  externalAssociateCode?: number;
  externalMessage?: string;
  durationMs: number;
};

/** Contrato financiero v2 (SIE-QUOTAS-FINANCIAL-02). */
export type SieFinancialServiceReference = {
  item: number;
  tipoServicio: number | null;
  servicioCodigo: number | null;
  estadoFacturacion: string | null;
  cortesia: boolean | null;
  encontrado: boolean;
};

export type SieFinancialQuota = {
  orgCod: string;
  socCod: string;
  socPagIte: number;
  tipoLineaOriginal: string;
  numeroCuotaFuncional: number | null;
  estadoAsociado: string | null;
  codigoPersona: string | null;
  importeOriginal: string | null;
  importeAbonado: string | null;
  saldoPendiente: string | null;
  monedaOriginal: string | null;
  monedaNormalizada: string | null;
  estadoFinanciero: string;
  anio: number;
  periodoInicio: string | null;
  periodoFin: string | null;
  periodoInicioOriginal: string | null;
  periodoFinOriginal: string | null;
  fechaEmision: string | null;
  fechaEmisionOriginal: string | null;
  estadoContable: string;
  documentoTipo: string | null;
  documentoSerie: string | null;
  documentoNumero: string | null;
  documentoFecha: string | null;
  documentoFechaOriginal: string | null;
  fechaPago: string | null;
  fechaPagoOriginal: string | null;
  referenciasServiciosContables: SieFinancialServiceReference[];
  estadoLegacy: string | null;
  saldoConsistente: boolean | null;
  periodoValido: boolean | null;
  importesConocidos: boolean | null;
  indicadoresCalidadFinanciera: string[];
  clasificacionDatosDesconocidos: string | null;
};

export type SieFinancialQuotaState =
  | { status: false; message: string }
  | {
      status: true;
      orgCod: string;
      socCod: string;
      estadoAsociado: string | null;
      codigoPersona: string | null;
      sistemaOrigen: string;
      versionContrato: string;
      fechaConsulta: string;
      cuotas: SieFinancialQuota[];
    };