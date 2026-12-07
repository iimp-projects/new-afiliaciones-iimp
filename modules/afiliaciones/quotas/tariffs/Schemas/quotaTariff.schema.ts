import { z } from "zod";
import { normalizeDecimalString } from "../Services/quotaTariffDecimal";

const decimalInput = z
  .union([z.string(), z.number()])
  .transform((value) => String(value).trim())
  .refine((value) => normalizeDecimalString(value) != null, "El importe no es un decimal válido.");

const optionalDecimalInput = z
  .union([z.string(), z.number(), z.null()])
  .optional()
  .transform((value) => (value == null ? null : String(value).trim()))
  .refine((value) => value == null || value === "" || normalizeDecimalString(value) != null, "El importe no es un decimal válido.");

const reasonSchema = z.string().trim().max(250).optional();

export const tariffCurrencySchema = z.enum(["PEN", "USD"]);

export const createYearConfigSchema = z.object({
  year: z.coerce.number().int().min(1900).max(2100),
  activo: decimalInput,
  colaborador: optionalDecimalInput,
  estudiante: decimalInput,
  currency: tariffCurrencySchema.default("PEN"),
  reason: reasonSchema,
}).strict();

export const updateYearConfigSchema = createYearConfigSchema.extend({
  expectedUpdatedAt: z.string().trim().optional(),
}).strict();

export const retireYearConfigSchema = z.object({
  reason: z.string().trim().min(3).max(250),
}).strict();

export const updateSingleTariffSchema = z.object({
  amount: decimalInput,
  currency: tariffCurrencySchema.optional(),
  reason: z.string().trim().min(3).max(250),
  expectedUpdatedAt: z.string().trim().optional(),
}).strict();

export const tariffListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
  year: z.coerce.number().int().min(1900).max(2100).optional(),
  status: z.enum(["ACTIVE", "RETIRED", "INERT"]).optional(),
  currency: z.string().trim().max(8).optional(),
  search: z.string().trim().max(100).optional(),
});

export const importExecuteSchema = z.object({
  confirm: z.literal(true),
  reason: reasonSchema,
}).strict();

export const idParamSchema = z.object({
  id: z.coerce.number().int().positive(),
});

export const yearParamSchema = z.object({
  year: z.coerce.number().int().min(1900).max(2100),
});

export type CreateYearConfigInput = z.infer<typeof createYearConfigSchema>;
export type UpdateYearConfigInput = z.infer<typeof updateYearConfigSchema>;
export type RetireYearConfigInput = z.infer<typeof retireYearConfigSchema>;
export type UpdateSingleTariffInput = z.infer<typeof updateSingleTariffSchema>;
export type TariffListQueryInput = z.infer<typeof tariffListQuerySchema>;
export type ImportExecuteInput = z.infer<typeof importExecuteSchema>;
