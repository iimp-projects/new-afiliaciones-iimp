/**
 * SIE-QUOTAS-LOCAL-SOURCE-CUTOVER-01
 *
 * Creacion individual de cuotas con persistencia directa en PostgreSQL.
 *
 * - No consulta ni escribe en la API de cuotas SIE.
 * - Identidad interna estable por persona/concepto/periodo (`sourceKey` unico),
 *   lo que evita duplicados incluso con reintentos concurrentes.
 * - Idempotencia explicita: una clave repetida devuelve la misma cuota; una
 *   clave distinta sobre la misma obligacion devuelve DUPLICATE_QUOTA.
 * - Todo ocurre en una transaccion con auditoria administrativa.
 */

import { z } from "zod";
import { Prisma, type DocumentType, type QuotaConcept } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { selectPrincipalInstitutionalCode } from "@/modules/shared/Utils/institutionalCode";
import type { QuotaCreationErrorCode, QuotaCreationIdentity, QuotaCreationPreview, QuotaCreationResult, SieQuotaPreview } from "../Models/QuotaCreation";
import { QuotaIdentityResolver, sha256 } from "./QuotaIdentityResolver";

export class LocalQuotaCreationError extends Error {
  public constructor(
    message: string,
    public readonly code: QuotaCreationErrorCode,
    public readonly status: 400 | 404 | 409 | 503,
  ) {
    super(message);
    this.name = "LocalQuotaCreationError";
  }
}

type Db = typeof prisma;
type Actor = { id: number };

type LocalIdentity = {
  personId: number;
  fullName: string;
  documentType: DocumentType;
  documentNumber: string;
  institutionalCode: string | null;
  categoryCode: string | null;
};

const LOCAL_PROVIDER = "AFILIACIONES";
const SUPPORTED_CURRENCIES = new Set(["S/", "US$"]);
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const createSchema = z
  .object({
    idempotencyKey: z.string().trim().min(16).max(80).regex(/^[A-Za-z0-9_-]+$/),
    concept: z.enum(["CUOTA", "INSCRIPCION"]),
    year: z.number().int().min(1900).max(2100),
    amount: z.union([z.number(), z.string()]),
    currency: z.enum(["S/", "US$"]),
    quotaNumber: z.number().int().positive().optional(),
    periodStart: z.string().regex(DATE_PATTERN).nullish(),
    periodEnd: z.string().regex(DATE_PATTERN).nullish(),
    membershipType: z.string().trim().min(1).max(40).optional(),
  })
  .strict();

type ParsedCreate = z.infer<typeof createSchema>;

export class LocalQuotaCreationService {
  private readonly resolver = new QuotaIdentityResolver();

  public constructor(private readonly db: Db = prisma) {}

  /** Vista previa local: sugiere el siguiente periodo a partir de la ultima cuota. */
  public async preview(personId: number): Promise<QuotaCreationPreview> {
    const identity = await this.resolveIdentity(personId);
    const last = await this.db.associateQuota.findFirst({
      where: { personId, concept: "CUOTA" },
      orderBy: [{ year: "desc" }, { quotaNumber: "desc" }],
    });
    const nextYear = last ? last.year + 1 : new Date().getUTCFullYear();
    const suggestion: SieQuotaPreview = {
      inicio: `${nextYear}-01-01`,
      fin: `${nextYear}-12-31`,
      anio: nextYear,
      importe: last ? last.amount.toFixed(2) : null,
      moneda: last?.currency ?? "S/",
      tipo: last?.membershipType ?? identity.categoryCode,
      puede: Boolean(last),
      motivo: last
        ? null
        : "No hay cuotas locales previas para sugerir importe y periodo. Registra la cuota con datos explicitos.",
      ultimaFin: last?.periodEnd ? last.periodEnd.toISOString().slice(0, 10) : null,
      anticipada: false,
      lineas: last ? 1 : null,
      socioCodigo: identity.institutionalCode,
      idempotencyKey: null,
      idempotente: false,
    };
    return { identity: toCreationIdentity(identity, suggestion.tipo), preview: suggestion, source: "POSTGRES" };
  }

  public async create(personId: number, actor: Actor, rawInput: unknown, correlationId: string): Promise<QuotaCreationResult> {
    const parsed = this.parse(rawInput);
    const identity = await this.resolveIdentity(personId);
    const concept = parsed.concept as QuotaConcept;
    const quotaNumber = concept === "CUOTA" ? parsed.quotaNumber ?? 1 : null;
    const amount = normalizeAmount(parsed.amount);
    const currency = normalizeCurrency(parsed.currency);
    const { periodStart, periodEnd } = normalizePeriod(parsed.periodStart ?? null, parsed.periodEnd ?? null, parsed.year);
    const membershipType = parsed.membershipType ?? identity.categoryCode ?? "A";

    const person = this.resolver.resolvePerson({ documentType: identity.documentType, documentNumber: identity.documentNumber });
    const sourceKey = buildSourceKey(person.personIdentityHash, concept, parsed.year, quotaNumber);
    const sourcePayloadHash = sha256(JSON.stringify({
      provider: LOCAL_PROVIDER,
      concept,
      quotaNumber,
      year: parsed.year,
      currency,
      amount,
      accountingStatus: "PENDIENTE",
      membershipType,
      paidAt: null,
      periodStart,
      periodEnd,
    }));

    const now = new Date();
    const createData: Prisma.AssociateQuotaUncheckedCreateInput = {
      personId,
      institutionalCode: identity.institutionalCode,
      provider: LOCAL_PROVIDER,
      documentType: person.documentType,
      documentNumberHash: person.documentNumberHash,
      sourceKey,
      sourcePayloadHash,
      concept,
      quotaNumber,
      year: parsed.year,
      currency,
      amount: new Prisma.Decimal(amount),
      accountingStatus: "PENDIENTE",
      membershipType,
      paidAt: null,
      periodStart: toDatabaseDate(periodStart),
      periodEnd: toDatabaseDate(periodEnd),
      receiptSerie: null,
      receiptNumber: null,
      financialStatus: "PENDIENTE",
      contractVersion: "local-v1",
      serviceReferences: { origin: "AFILIACIONES_LOCAL", idempotencyKey: parsed.idempotencyKey } as Prisma.InputJsonValue,
      isPresentInLastSuccessfulSync: true,
      lastSeenAt: now,
    };

    const outcome = await this.db.$transaction(async (tx) => {
      const existing = await tx.associateQuota.findUnique({ where: { sourceKey } });
      if (existing) return this.replayOrConflict(existing, parsed.idempotencyKey);

      try {
        const created = await tx.associateQuota.create({ data: createData });
        await tx.auditLog.create({
          data: {
            traceId: correlationId,
            userId: actor.id,
            action: "QUOTA_LOCAL_CREATE",
            entity: "AssociateQuota",
            entityId: String(created.id),
            newValues: {
              sourceKey,
              personId,
              institutionalCode: identity.institutionalCode,
              concept,
              quotaNumber,
              year: parsed.year,
              currency,
              amount,
              idempotencyKey: parsed.idempotencyKey,
            },
          },
        });
        return { quota: created, idempotent: false };
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          const raced = await tx.associateQuota.findUnique({ where: { sourceKey } });
          if (raced) return this.replayOrConflict(raced, parsed.idempotencyKey);
        }
        throw error;
      }
    });

    const preview = toResultPreview(outcome.quota);
    return {
      identity: toCreationIdentity(identity, preview.tipo),
      preview,
      source: "POSTGRES",
      idempotent: outcome.idempotent,
      syncStatus: "SYNCED",
      syncMessage: null,
      message: outcome.idempotent
        ? "La cuota local ya existia para esta clave de idempotencia; no se duplico."
        : "La cuota fue registrada en la base de datos local.",
    };
  }

  private parse(rawInput: unknown): ParsedCreate {
    const parsed = createSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new LocalQuotaCreationError(
        "La solicitud de creacion local requiere clave de idempotencia, concepto, periodo, moneda e importe validos.",
        "INVALID_INPUT",
        400,
      );
    }
    return parsed.data;
  }

  private replayOrConflict(existing: { id: number; sourceKey: string; serviceReferences: Prisma.JsonValue | null; personId: number | null; institutionalCode: string | null; concept: QuotaConcept; quotaNumber: number | null; year: number; currency: string; amount: Prisma.Decimal; accountingStatus: string; membershipType: string; periodStart: Date | null; periodEnd: Date | null; paidAt: Date | null }, idempotencyKey: string): { quota: typeof existing; idempotent: boolean } {
    const reference = extractIdempotencyKey(existing.serviceReferences);
    if (reference === idempotencyKey) return { quota: existing, idempotent: true };
    throw new LocalQuotaCreationError(
      "Ya existe una cuota local para el mismo asociado, concepto, periodo y numero. No se duplicara.",
      "DUPLICATE_QUOTA",
      409,
    );
  }

  private async resolveIdentity(personId: number): Promise<LocalIdentity> {
    const person = await this.db.person.findUnique({
      where: { id: personId },
      select: {
        id: true,
        firstName: true,
        paternalLastName: true,
        maternalLastName: true,
        documentType: true,
        documentNumber: true,
        sieAssociateRecords: {
          select: {
            externalCode: true,
            linkStatus: true,
            sourceType: true,
            vigente: true,
            category: { select: { code: true, mappedAffiliateType: true } },
          },
        },
      },
    });
    if (!person) throw new LocalQuotaCreationError("El asociado local no existe.", "PERSON_NOT_FOUND", 404);

    const principalCode = selectPrincipalInstitutionalCode(person.sieAssociateRecords);
    const principalRecord = principalCode
      ? person.sieAssociateRecords.find((record) => record.externalCode.trim() === principalCode)
      : null;

    return {
      personId: person.id,
      fullName: [person.firstName, person.paternalLastName, person.maternalLastName].filter(Boolean).join(" "),
      documentType: person.documentType,
      documentNumber: person.documentNumber,
      institutionalCode: principalCode,
      categoryCode: principalRecord?.sourceType?.trim() || principalRecord?.category?.code?.trim() || null,
    };
  }
}

function buildSourceKey(personIdentityHash: string, concept: QuotaConcept, year: number, quotaNumber: number | null): string {
  const period = concept === "CUOTA" ? `${year}|${quotaNumber ?? 0}` : `${year}|0`;
  return `${LOCAL_PROVIDER}|${personIdentityHash}|${concept}|${period}`;
}

function normalizeAmount(value: string | number): string {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    throw new LocalQuotaCreationError("El importe de la cuota debe ser un numero positivo.", "INVALID_INPUT", 400);
  }
  const minor = Math.round(numeric * 100);
  if (!Number.isSafeInteger(minor) || Math.abs(numeric * 100 - minor) > 1e-7) {
    throw new LocalQuotaCreationError("El importe excede la precision soportada (2 decimales).", "INVALID_INPUT", 400);
  }
  return (minor / 100).toFixed(2);
}

function normalizeCurrency(value: string): string {
  if (!SUPPORTED_CURRENCIES.has(value)) {
    throw new LocalQuotaCreationError("La moneda debe ser S/ o US$.", "INVALID_INPUT", 400);
  }
  return value;
}

function normalizePeriod(start: string | null, end: string | null, year: number): { periodStart: string | null; periodEnd: string | null } {
  const periodStart = start ?? `${year}-01-01`;
  const periodEnd = end ?? `${year}-12-31`;
  if (!isValidDate(periodStart) || !isValidDate(periodEnd)) {
    throw new LocalQuotaCreationError("El periodo de la cuota no es valido.", "INVALID_INPUT", 400);
  }
  if (periodStart > periodEnd) {
    throw new LocalQuotaCreationError("El inicio del periodo no puede ser posterior al fin.", "INVALID_INPUT", 400);
  }
  return { periodStart, periodEnd };
}

function isValidDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function toDatabaseDate(value: string | null): Date | null {
  return value ? new Date(`${value}T00:00:00.000Z`) : null;
}

function extractIdempotencyKey(reference: Prisma.JsonValue | null): string | null {
  if (!reference || typeof reference !== "object" || Array.isArray(reference)) return null;
  const value = (reference as Record<string, unknown>).idempotencyKey;
  return typeof value === "string" ? value : null;
}

function toCreationIdentity(identity: LocalIdentity, membershipType: string | null): QuotaCreationIdentity {
  return {
    personId: identity.personId,
    fullName: identity.fullName,
    documentType: identity.documentType,
    documentNumber: identity.documentNumber,
    institutionalCode: identity.institutionalCode ?? "",
    categoryCode: identity.categoryCode,
    membershipType,
  };
}

function toResultPreview(quota: {
  institutionalCode: string | null;
  year: number;
  currency: string;
  amount: Prisma.Decimal;
  membershipType: string;
  periodStart: Date | null;
  periodEnd: Date | null;
  paidAt: Date | null;
}): SieQuotaPreview {
  return {
    inicio: quota.periodStart ? quota.periodStart.toISOString().slice(0, 10) : null,
    fin: quota.periodEnd ? quota.periodEnd.toISOString().slice(0, 10) : null,
    anio: quota.year,
    importe: quota.amount.toFixed(2),
    moneda: quota.currency,
    tipo: quota.membershipType,
    puede: true,
    motivo: null,
    ultimaFin: null,
    anticipada: false,
    lineas: 1,
    socioCodigo: quota.institutionalCode,
    idempotencyKey: null,
    idempotente: false,
  };
}
