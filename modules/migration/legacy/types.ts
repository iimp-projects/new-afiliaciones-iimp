/**
 * Tipos del dominio de migración legacy → nuevo modelo.
 *
 * Se usan literales de cadena equivalentes a los enums de Prisma para que las
 * transformaciones sean funciones puras y testeables sin depender del cliente
 * Prisma ni de una base de datos activa.
 */

export type DocumentType = "DNI" | "CE" | "PASSPORT" | "OTHER";
export type Gender = "MALE" | "FEMALE" | "OTHER" | "PREFER_NOT_TO_SAY";
export type AffiliateType = "ACTIVE" | "STUDENT";
export type ApplicationStatus =
  | "DRAFT"
  | "PENDING"
  | "UNDER_EVALUACION"
  | "OBSERVED"
  | "RESOLVED"
  | "READY_FOR_PAYMENT"
  | "COMPLETED"
  | "REJECTED";
export type EndorsementStatus = "PENDING" | "APPROVED" | "REJECTED" | "INACTIVE";
export type DocumentCategory =
  | "CV"
  | "RECOMMENDATION_LETTER"
  | "SWORN_DECLARATION"
  | "ID_DOCUMENT"
  | "DEGREE_CERTIFICATE"
  | "PAYMENT_VOUCHER"
  | "OTHER";

/** Fila legacy de `app_ficha` (sólo las columnas que consume la migración). */
export interface LegacyFicha {
  fichnro: number;
  nroficha: string | null;
  modalidad: string | null;
  tipodoc: string | null;
  nrodoc: string | null;
  nombre: string | null;
  apellido: string | null;
  apellidom: string | null;
  lugarnac: string | null;
  fechanac: Date | string | null;
  genero: string | null;
  pais: string | null;
  depa: string | null;
  prov: string | null;
  dist: string | null;
  direccion: string | null;
  telefono: string | null;
  celular: string | null;
  correo: string | null;
  correo2: string | null;
  univ: string | null;
  nomuni: string | null;
  titulo: string | null;
  espe: string | null;
  espe2: string | null;
  anioi: string | null;
  anioe: string | null;
  empresa: string | null;
  area: string | null;
  cargo: string | null;
  direcemp: string | null;
  rucemp: string | null;
  tlfemp: string | null;
  correoemp: string | null;
  dniaval1: string | null;
  codaval1: string | null;
  nombreaval1: string | null;
  correoaval1: string | null;
  dniaval2: string | null;
  codaval2: string | null;
  nombreaval2: string | null;
  correoaval2: string | null;
  montot: string | number | null;
  moneda: string | null;
  comprobante: string | null;
  compruc: string | null;
  comprazon: string | null;
  compdirec: string | null;
  compcorreo: string | null;
  carta: string | null;
  voucher: string | null;
  estado: string | null;
  fechaparob: Date | string | null;
  intestaval1: number | null;
  intestaval2: number | null;
  fectraaval1: Date | string | null;
  fectraaval2: Date | string | null;
  fechapago: Date | string | null;
  fechareg: Date | string | null;
  fotoper: string | null;
  documentoadj: string | null;
  declaracion_jurada: string | null;
  cv_documento: string | null;
  val_asociados: number | null;
  val_logistica: number | null;
  enviado_comite: number | null;
  fecha_envio_comite: Date | string | null;
  colegio: string | null;
  nrocolegio: string | null;
  anexoemp: string | null;
  ciclo: string | null;
}

/**
 * Identidad legacy de `avst_user` (fase 1). Excluye deliberadamente `vusu_cla`
 * (hash de contraseña): la migración NO importa contraseñas legacy.
 */
export interface LegacyUserIdentity {
  iusuId: number;
  email: string | null;
  documentNumber: string | null;
}
