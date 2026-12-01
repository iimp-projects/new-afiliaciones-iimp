import { z } from "zod";
import {
  APP_PERSON_DOCUMENT_TYPES,
  SIE_PERSON_CLASSIFICATIONS,
  SIE_PERSON_DOCUMENT_TYPES,
  SIE_PERSON_RESULTS,
  type InstitutionalPersonLookupRequest,
  type SiePersonLookupResponse,
} from "../Models/SiePersonLookup";

const DNI_PATTERN = /^\d{8}$/;
const FOREIGN_DOCUMENT_PATTERN = /^[A-Za-z0-9-]{1,15}$/;

const appPersonDocumentTypeSchema = z
  .enum(APP_PERSON_DOCUMENT_TYPES)
  .transform((value) => (value === "PASAPORTE" ? "PASSPORT" : value));

export const institutionalPersonLookupRequestSchema: z.ZodType<InstitutionalPersonLookupRequest> = z
  .object({
    tipoDocumento: appPersonDocumentTypeSchema,
    numeroDocumento: z.string().trim().min(1).max(15),
  })
  .superRefine((value, ctx) => {
    const pattern = value.tipoDocumento === "DNI" ? DNI_PATTERN : FOREIGN_DOCUMENT_PATTERN;
    if (!pattern.test(value.numeroDocumento)) {
      ctx.addIssue({
        code: "custom",
        path: ["numeroDocumento"],
        message:
          value.tipoDocumento === "DNI"
            ? "El DNI debe tener 8 dígitos."
            : "El documento debe tener entre 1 y 15 caracteres alfanuméricos o guiones.",
      });
    }
  });

export const siePersonLookupRequestSchema = z
  .object({
    tipoDocumento: z.enum(SIE_PERSON_DOCUMENT_TYPES),
    numeroDocumento: z.string().trim().min(1).max(15),
  })
  .superRefine((value, ctx) => {
    const pattern = value.tipoDocumento === "DNI" ? DNI_PATTERN : FOREIGN_DOCUMENT_PATTERN;
    if (!pattern.test(value.numeroDocumento)) {
      ctx.addIssue({
        code: "custom",
        path: ["numeroDocumento"],
        message:
          value.tipoDocumento === "DNI"
            ? "El DNI debe tener 8 dígitos."
            : "El documento debe tener entre 1 y 15 caracteres alfanuméricos o guiones.",
      });
    }
  });

const dateStringSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida.")
  .refine(isValidDate, "Fecha inválida.");

const nullableText = z.string().nullable();
const nullableNonEmptyText = z.string().min(1).nullable();

const personSchema = z.object({
  codigo: z.string().min(1),
  tipoDocumento: z.enum(SIE_PERSON_DOCUMENT_TYPES),
  numeroDocumento: z.string().min(1),
  nombres: nullableText,
  apellidoPaterno: nullableText,
  apellidoMaterno: nullableText,
  dadoDeBaja: z.boolean(),
  fallecido: z.boolean(),
});

export const siePersonSituationSchema = z.object({
  tieneRegistro: z.boolean(),
  codigoAsociado: nullableNonEmptyText,
  estado: nullableNonEmptyText,
  estadoDescripcion: nullableText,
  fechaIncorporacion: dateStringSchema.nullable(),
  finMembresia: dateStringSchema.nullable(),
  cantidadRegistros: z.number().int().min(0),
  cantidadRegistrosHistoricos: z.number().int().min(0),
  clasificacionIngreso: z.enum(SIE_PERSON_CLASSIFICATIONS),
  nuevoPermitido: z.boolean(),
  reingresoPermitido: z.boolean(),
  bloqueos: z.array(z.string()),
  motivo: nullableText,
});

export const siePersonLookupResponseSchema: z.ZodType<SiePersonLookupResponse> = z
  .object({
    estado: z.boolean(),
    resultado: z.enum(SIE_PERSON_RESULTS),
    persona: personSchema.nullable(),
    situacionInstitucional: siePersonSituationSchema.nullable(),
    coincidencias: z.number().int().nullable(),
    motivo: z.string().nullable(),
  })
  .superRefine((value, ctx) => {
    if (value.resultado === "FOUND") {
      requireIssue(value.estado === true, ctx, ["estado"], "FOUND requiere estado=true.");
      requireIssue(value.persona !== null, ctx, ["persona"], "FOUND requiere persona.");
      requireIssue(value.situacionInstitucional !== null, ctx, ["situacionInstitucional"], "FOUND requiere situación institucional.");
      requireIssue(value.coincidencias === null, ctx, ["coincidencias"], "FOUND no debe traer coincidencias.");
      if (!value.situacionInstitucional) return;

      const situation = value.situacionInstitucional;
      requireIssue(
        situation.cantidadRegistrosHistoricos === Math.max(0, situation.cantidadRegistros - 1),
        ctx,
        ["situacionInstitucional", "cantidadRegistrosHistoricos"],
        "cantidadRegistrosHistoricos debe ser cantidadRegistros - 1.",
      );

      const classification = situation.clasificacionIngreso;
      if (classification === "NUEVO") {
        requireIssue(!situation.tieneRegistro, ctx, ["situacionInstitucional", "tieneRegistro"], "NUEVO no debe tener registro.");
        requireIssue(situation.cantidadRegistros === 0, ctx, ["situacionInstitucional", "cantidadRegistros"], "NUEVO debe tener 0 registros.");
        requireIssue(situation.codigoAsociado === null, ctx, ["situacionInstitucional", "codigoAsociado"], "NUEVO no debe tener código.");
        requireIssue(situation.estado === null, ctx, ["situacionInstitucional", "estado"], "NUEVO no debe tener estado.");
        requireIssue(!situation.fechaIncorporacion && !situation.finMembresia, ctx, ["situacionInstitucional"], "NUEVO no debe tener fechas de membresía.");
        requireIssue(situation.nuevoPermitido && !situation.reingresoPermitido, ctx, ["situacionInstitucional"], "NUEVO debe permitir solo nuevo ingreso.");
      } else if (classification === "REINGRESO") {
        requireIssue(situation.tieneRegistro && !!situation.codigoAsociado, ctx, ["situacionInstitucional"], "REINGRESO requiere registro y código.");
        requireIssue(situation.cantidadRegistros >= 1, ctx, ["situacionInstitucional", "cantidadRegistros"], "REINGRESO requiere al menos un registro.");
        requireIssue(!situation.nuevoPermitido && situation.reingresoPermitido, ctx, ["situacionInstitucional"], "REINGRESO debe permitir solo reingreso.");
      } else if (classification === "ASOCIADO_EXISTENTE") {
        requireIssue(situation.tieneRegistro && !!situation.codigoAsociado, ctx, ["situacionInstitucional"], "ASOCIADO_EXISTENTE requiere registro y código.");
        requireIssue(situation.cantidadRegistros >= 1, ctx, ["situacionInstitucional", "cantidadRegistros"], "ASOCIADO_EXISTENTE requiere al menos un registro.");
        requireIssue(!situation.nuevoPermitido && !situation.reingresoPermitido, ctx, ["situacionInstitucional"], "ASOCIADO_EXISTENTE no debe permitir alta.");
      } else {
        requireIssue(!situation.nuevoPermitido && !situation.reingresoPermitido, ctx, ["situacionInstitucional"], "BLOQUEADO/REVISION_MANUAL no debe permitir alta.");
      }
      return;
    }

    if (value.resultado === "NOT_FOUND") {
      requireIssue(value.estado === false, ctx, ["estado"], "NOT_FOUND requiere estado=false.");
      requireIssue(value.persona === null, ctx, ["persona"], "NOT_FOUND no debe traer persona.");
      requireIssue(value.situacionInstitucional === null, ctx, ["situacionInstitucional"], "NOT_FOUND no debe traer situación.");
      requireIssue(value.coincidencias === null, ctx, ["coincidencias"], "NOT_FOUND no debe traer coincidencias.");
      requireIssue(!!value.motivo, ctx, ["motivo"], "NOT_FOUND requiere motivo.");
      return;
    }

    // AMBIGUOUS
    requireIssue(value.estado === false, ctx, ["estado"], "AMBIGUOUS requiere estado=false.");
    requireIssue(value.persona === null, ctx, ["persona"], "AMBIGUOUS no debe elegir persona.");
    requireIssue(value.situacionInstitucional === null, ctx, ["situacionInstitucional"], "AMBIGUOUS no debe traer situación.");
    requireIssue(value.coincidencias !== null && value.coincidencias >= 2, ctx, ["coincidencias"], "AMBIGUOUS requiere al menos 2 coincidencias.");
    requireIssue(!!value.motivo, ctx, ["motivo"], "AMBIGUOUS requiere motivo.");
  });

function requireIssue(condition: boolean, ctx: z.RefinementCtx, path: (string | number)[], message: string): void {
  if (!condition) ctx.addIssue({ code: "custom", path, message });
}

function isValidDate(value: string): boolean {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}
