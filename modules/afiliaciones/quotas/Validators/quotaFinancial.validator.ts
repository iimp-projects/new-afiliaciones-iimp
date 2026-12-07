import { z } from "zod";

const socCodSchema = z.string().trim().regex(/^[A-Za-z0-9_-]{1,10}$/, "SocCod inválido.");

export const financialBackfillRequestSchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).optional(),
  offset: z.coerce.number().int().min(0).optional(),
  socCods: z.array(socCodSchema).max(50).optional(),
  allowHistoricalInsert: z.boolean().optional(),
  resumeRunId: z.coerce.number().int().positive().optional(),
}).strict();

export const financialReconciliationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(10),
  offset: z.coerce.number().int().min(0).default(0),
  socCods: z.string().trim().optional(),
});

export function parseSocCods(value: string | null | undefined): string[] | undefined {
  if (!value || !value.trim()) return undefined;
  return value.split(",").map((item) => item.trim()).filter(Boolean).slice(0, 50);
}
