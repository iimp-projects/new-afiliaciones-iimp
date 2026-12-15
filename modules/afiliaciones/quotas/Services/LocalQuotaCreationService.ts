/**
 * SIE-QUOTAS-LOCAL-SOURCE-CUTOVER-01 + ADVANCE-QUOTAS-IMPLEMENTATION-02
 *
 * Creacion individual y por anualidades de cuotas con persistencia directa en
 * PostgreSQL. No consulta ni escribe en la API de cuotas SIE.
 *
 * - Identidad interna estable por persona/concepto/periodo (`sourceKey` unico).
 * - La tarifa institucional vigente se resuelve en servidor y se registra en la
 *   obligacion (serviceReferences.tariff). El importe enviado solo se acepta si
 *   coincide con la tarifa.
 * - Crear una cuota no genera pagos, vouchers, comprobantes, vigencia ni carnet.
 */

import { z } from "zod";
import { Prisma, type DocumentType, type QuotaConcept } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { selectPrincipalInstitutionalCode } from "@/modules/shared/Utils/institutionalCode";
import type {
  QuotaAnnualitiesCreateResult,
  QuotaAnnualitiesPreview,
  QuotaAnnualitiesPreviewLine,
  QuotaCreationErrorCode,
  QuotaCreationIdentity,
  QuotaCreationPreview,
  QuotaCreationResult,
  QuotaTariffSnapshot,
  SieQuotaPreview,
} from "../Models/QuotaCreation";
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
const MAX_BATCH_ANNUALITIES = 100;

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

const annualitiesSchema = z
  .object({
    idempotencyKey: z.string().trim().min(16).max(80).regex(/^[A-Za-z0-9_-]+$/),
    years: z.array(z.number().int().min(1900).max(2100)).optional(),
    fromYear: z.number().int().min(1900).max(2100).optional(),
    toYear: z.number().int().min(1900).max(2100).optional(),
    membershipType: z.string().trim().min(1).max(40).optional(),
  })
  .strict();

type ParsedCreate = z.infer<typeof createSchema>;
type ParsedAnnualities = z.infer<typeof annualitiesSchema>;

type ExistingQuota = {
  id: number;
  sourceKey: string;
  personId: number | null;
  institutionalCode: string | null;
  provider: string;
  concept: QuotaConcept;
  quotaNumber: number | null;
  year: number;
  currency: string;
  amount: Prisma.Decimal;
  accountingStatus: string;
  membershipType: string;
  periodStart: Date | null;
  periodEnd: Date | null;
  paidAt: Date | null;
  serviceReferences: Prisma.JsonValue | null;
};

export class LocalQuotaCreationService {
  private readonly resolver = new QuotaIdentityResolver();

  public constructor(private readonly db: Db = prisma) {}

  /** Vista previa local: sugiere el siguiente periodo y la tarifa vigente. */
  public async preview(personId: number): Promise<QuotaCreationPreview> {
    const identity = await this.resolveIdentity(personId);
    const last = await this.db.associateQuota.findFirst({
      where: { personId, concept: "CUOTA" },
      orderBy: [{ year: "desc" }, { quotaNumber: "desc" }],
    });
    const nextYear = last ? last.year + 1 : new Date().getUTCFullYear();
    const tariff = await this.findTariff(nextYear, identity, last?.membershipType ?? identity.categoryCode ?? null);
    const suggestion: SieQuotaPreview = {
      inicio: `${nextYear}-01-01`,
      fin: `${nextYear}-12-31`,
      anio: nextYear,
      importe: tariff?.amount ?? (last ? last.amount.toFixed(2) : null),
      moneda: tariff?.currency ?? last?.currency ?? "S/",
      tipo: last?.membershipType ?? identity.categoryCode,
      puede: Boolean(tariff ?? last),
      motivo: tariff
        ? null
        : last
          ? `No existe tarifa institucional activa para ${nextYear}; la cuota no podrá crearse hasta que se apruebe.`
          : "No hay cuotas locales previas ni tarifa para sugerir importe y periodo. Registra la cuota con datos explícitos.",
      ultimaFin: last?.periodEnd ? last.periodEnd.toISOString().slice(0, 10) : null,
      anticipada: false,
      lineas: last ? 1 : null,
      socioCodigo: identity.institutionalCode,
      idempotencyKey: null,
      idempotente: false,
    };
    return { identity: toCreationIdentity(identity, suggestion.tipo), preview: suggestion, source: "POSTGRES" };
  }

  /** Vista previa de una o varias anualidades (selección o rango). */
  public async previewAnnualities(personId: number, rawInput: unknown): Promise<QuotaAnnualitiesPreview> {
    const parsed = this.parseAnnualities(rawInput);
    const years = expandYears(parsed);
    const identity = await this.resolveIdentity(personId);
    const lines: QuotaAnnualitiesPreviewLine[] = [];
    for (const year of years) {
      lines.push(await this.previewYear(identity, year, parsed.membershipType ?? null));
    }
    const currency = lines.find((line) => line.currency)?.currency ?? null;
    const total = lines.reduce((sum, line) => sum + Number(line.amount ?? 0), 0);
    return {
      identity: toCreationIdentity(identity, parsed.membershipType ?? identity.categoryCode),
      source: "POSTGRES",
      lines,
      totalAmount: total.toFixed(2),
      currency,
      canCreateAll: lines.every((line) => line.status !== "TARIFF_NOT_FOUND" && (line.currency == null || currency == null || line.currency === currency)),
    };
  }

  /** Creación individual de una anualidad/cuota. */
  public async create(personId: number, actor: Actor, rawInput: unknown, correlationId: string): Promise<QuotaCreationResult> {
    const parsed = this.parse(rawInput);
    const identity = await this.resolveIdentity(personId);
    const concept = parsed.concept as QuotaConcept;
    const quotaNumber = concept === "CUOTA" ? parsed.quotaNumber ?? 1 : null;
    const membershipType = parsed.membershipType ?? identity.categoryCode ?? "A";

    let tariff: QuotaTariffSnapshot | null = null;
    let amount: string;
    let currency: string;
    if (concept === "CUOTA") {
      tariff = await this.requireTariff(parsed.year, identity, membershipType);
      const providedAmount = normalizeAmount(parsed.amount);
      const providedCurrency = normalizeCurrency(parsed.currency);
      if (providedCurrency !== tariff.currency) {
        throw new LocalQuotaCreationError(
          `La moneda debe coincidir con la tarifa institucional vigente (${tariff.currency}).`,
          "CURRENCY_MISMATCH",
          400,
        );
      }
      if (Math.abs(Number(providedAmount) - Number(tariff.amount)) > 0.0001) {
        throw new LocalQuotaCreationError(
          `El importe debe coincidir con la tarifa institucional vigente para ${parsed.year} (${tariff.currency} ${tariff.amount}).`,
          "AMOUNT_MISMATCH",
          400,
        );
      }
      amount = tariff.amount;
      currency = tariff.currency;
    } else {
      amount = normalizeAmount(parsed.amount);
      currency = normalizeCurrency(parsed.currency);
    }

    const { periodStart, periodEnd } = normalizePeriod(parsed.periodStart ?? null, parsed.periodEnd ?? null, parsed.year);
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
      tariff,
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
      serviceReferences: {
        origin: "AFILIACIONES_LOCAL",
        idempotencyKey: parsed.idempotencyKey,
        ...(tariff ? { tariff } : {}),
      } as Prisma.InputJsonValue,
      isPresentInLastSuccessfulSync: true,
      lastSeenAt: now,
    };

    let outcome: { quota: ExistingQuota; idempotent: boolean; existingNatural: boolean };
    try {
      outcome = await this.db.$transaction(async (tx) => {
        const existing = await tx.associateQuota.findUnique({ where: { sourceKey } });
        if (existing) return { ...this.replayOrConflict(existing, parsed.idempotencyKey), existingNatural: false };

        const natural = await tx.associateQuota.findFirst({
          where: { personId, concept, year: parsed.year, isPresentInLastSuccessfulSync: true },
          orderBy: [{ id: "asc" }],
        });
        if (natural) return { quota: natural, idempotent: true, existingNatural: true };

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
              tariff: tariff ? { id: tariff.id, year: tariff.year, category: tariff.membershipCategory, variant: tariff.variant, amount: tariff.amount, currency: tariff.currency, source: tariff.source } : null,
            },
          },
        });
        return { quota: created, idempotent: false, existingNatural: false };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const raced = await this.db.associateQuota.findUnique({ where: { sourceKey } });
        if (raced) {
          outcome = { ...this.replayOrConflict(raced, parsed.idempotencyKey), existingNatural: false };
        } else {
          const natural = await this.db.associateQuota.findFirst({
            where: { personId, concept, year: parsed.year, isPresentInLastSuccessfulSync: true },
            orderBy: [{ id: "asc" }],
          });
          if (!natural) throw error;
          outcome = { quota: natural, idempotent: true, existingNatural: true };
        }
      } else {
        throw error;
      }
    }

    const preview = toResultPreview(outcome.quota);
    return {
      identity: toCreationIdentity(identity, preview.tipo),
      preview,
      source: "POSTGRES",
      idempotent: outcome.idempotent,
      syncStatus: "SYNCED",
      syncMessage: null,
      message: outcome.existingNatural
        ? "La cuota ya existía para el mismo asociado, concepto y periodo; se reutilizó la obligación existente sin duplicarla."
        : outcome.idempotent
          ? "La cuota local ya existía para esta clave de idempotencia; no se duplicó."
          : "La cuota fue registrada en la base de datos local.",
    };
  }

  /** Creación de múltiples anualidades (selección o rango), sin límite de negocio. */
  public async createAnnualities(personId: number, actor: Actor, rawInput: unknown, correlationId: string): Promise<QuotaAnnualitiesCreateResult> {
    const parsed = this.parseAnnualities(rawInput);
    const years = expandYears(parsed);
    const identity = await this.resolveIdentity(personId);
    const previewLines: QuotaAnnualitiesPreviewLine[] = [];
    for (const year of years) previewLines.push(await this.previewYear(identity, year, parsed.membershipType ?? null));

    const missing = previewLines.find((line) => line.status === "TARIFF_NOT_FOUND");
    if (missing) {
      throw new LocalQuotaCreationError(
        `No existe tarifa institucional activa para el año ${missing.year}; no se creó ninguna anualidad.`,
        "TARIFF_NOT_FOUND",
        409,
      );
    }
    const currencies = new Set(previewLines.map((line) => line.currency).filter((value): value is string => Boolean(value)));
    if (currencies.size > 1) {
      throw new LocalQuotaCreationError("Las anualidades seleccionadas tienen tarifas en monedas distintas.", "CURRENCY_MISMATCH", 400);
    }

    const resultLines: QuotaAnnualitiesCreateResult["lines"] = [];
    for (const line of previewLines) {
      if (line.status === "EXISTS") {
        resultLines.push({ ...line, result: "EXISTING", quotaId: line.quotaId, idempotent: true });
        continue;
      }
      const tariff = line.tariff;
      if (!tariff) throw new LocalQuotaCreationError(`No existe tarifa institucional activa para el año ${line.year}.`, "TARIFF_NOT_FOUND", 409);
      const perYearKey = derivePerYearKey(parsed.idempotencyKey, line.year);
      const created = await this.create(
        personId,
        actor,
        {
          idempotencyKey: perYearKey,
          concept: "CUOTA",
          year: line.year,
          quotaNumber: line.quotaNumber ?? 1,
          amount: tariff.amount,
          currency: tariff.currency,
          periodStart: line.periodStart,
          periodEnd: line.periodEnd,
          membershipType: parsed.membershipType,
        },
        `${correlationId}:${line.year}`,
      );
      const createdId = await this.findAnnualQuotaId(personId, line.year);
      const existed = created.message.includes("reutilizó la obligación existente");
      resultLines.push({
        ...line,
        status: existed ? "EXISTS" : "CREATE",
        quotaId: createdId,
        amount: created.preview.importe ?? tariff.amount,
        currency: created.preview.moneda ?? tariff.currency,
        periodStart: created.preview.inicio ?? line.periodStart,
        periodEnd: created.preview.fin ?? line.periodEnd,
        result: existed ? "EXISTING" : created.idempotent ? "REPLAYED" : "CREATED",
        idempotent: created.idempotent,
        message: created.message,
      });
    }

    const createdCount = resultLines.filter((line) => line.result === "CREATED").length;
    const existingCount = resultLines.length - createdCount;
    const totalAmount = resultLines.reduce((sum, line) => sum + Number(line.amount ?? 0), 0).toFixed(2);
    const currency = resultLines.find((line) => line.currency)?.currency ?? null;
    if (createdCount > 0) {
      await this.db.auditLog.create({
        data: {
          traceId: correlationId,
          userId: actor.id,
          action: "QUOTA_LOCAL_BATCH_CREATE",
          entity: "AssociateQuota",
          entityId: String(personId),
          newValues: {
            batchIdempotencyKey: parsed.idempotencyKey,
            years: resultLines.map((line) => line.year),
            created: createdCount,
            existing: existingCount,
            totalAmount,
            currency,
          },
        },
      });
    }
    return {
      identity: toCreationIdentity(identity, parsed.membershipType ?? identity.categoryCode),
      source: "POSTGRES",
      batchIdempotencyKey: parsed.idempotencyKey,
      lines: resultLines,
      created: createdCount,
      existing: existingCount,
      totalAmount,
      currency,
      message: createdCount > 0
        ? `${createdCount} anualidad(es) creada(s)${existingCount > 0 ? `; ${existingCount} existente(s) reutilizada(s)` : ""}.`
        : "Las anualidades seleccionadas ya existían; no se crearon duplicados.",
    };
  }

  private async previewYear(identity: LocalIdentity, year: number, membershipTypeOverride: string | null): Promise<QuotaAnnualitiesPreviewLine> {
    const periodStart = `${year}-01-01`;
    const periodEnd = `${year}-12-31`;
    const existing = await this.db.associateQuota.findFirst({
      where: { personId: identity.personId, concept: "CUOTA", year, isPresentInLastSuccessfulSync: true },
      orderBy: [{ id: "asc" }],
    });
    if (existing) {
      return {
        year,
        status: "EXISTS",
        quotaId: existing.id,
        sourceKey: existing.sourceKey,
        provider: existing.provider,
        concept: "CUOTA",
        quotaNumber: existing.quotaNumber,
        amount: existing.amount.toFixed(2),
        currency: existing.currency,
        periodStart: existing.periodStart ? existing.periodStart.toISOString().slice(0, 10) : periodStart,
        periodEnd: existing.periodEnd ? existing.periodEnd.toISOString().slice(0, 10) : periodEnd,
        tariff: extractTariffSnapshot(existing.serviceReferences),
        message: existing.provider === "AFILIACIONES"
          ? "La anualidad ya existe en Afiliaciones; se reutilizará."
          : "La anualidad ya existe en el espejo SIE; se reutilizará sin duplicarla.",
      };
    }
    const membershipType = membershipTypeOverride ?? identity.categoryCode ?? "A";
    const tariff = await this.findTariff(year, identity, membershipType);
    if (!tariff) {
      return {
        year,
        status: "TARIFF_NOT_FOUND",
        quotaId: null,
        sourceKey: null,
        provider: null,
        concept: "CUOTA",
        quotaNumber: 1,
        amount: null,
        currency: null,
        periodStart,
        periodEnd,
        tariff: null,
        message: `No existe tarifa institucional activa para ${year}.`,
      };
    }
    return {
      year,
      status: "CREATE",
      quotaId: null,
      sourceKey: null,
      provider: "AFILIACIONES",
      concept: "CUOTA",
      quotaNumber: 1,
      amount: tariff.amount,
      currency: tariff.currency,
      periodStart,
      periodEnd,
      tariff,
      message: tariff.fallback
        ? `Anualidad pendiente de creación con tarifa institucional vigente (tarifa base ${tariff.year}).`
        : "Anualidad pendiente de creación con tarifa institucional vigente.",
    };
  }

  private async findAnnualQuotaId(personId: number, year: number): Promise<number | null> {
    const row = await this.db.associateQuota.findFirst({
      where: { personId, concept: "CUOTA", year, isPresentInLastSuccessfulSync: true },
      orderBy: [{ id: "asc" }],
      select: { id: true },
    });
    return row?.id ?? null;
  }

  private async resolveTariffCategory(identity: LocalIdentity, membershipType: string): Promise<{ membershipCategory: "ACTIVO" | "ESTUDIANTE"; variant: "STANDARD" | "STUDENT" }> {
    const raw = `${identity.categoryCode ?? ""} ${membershipType}`.trim().toUpperCase();
    const isStudent = identity.categoryCode?.toUpperCase() === "E"
      || /ESTUDIANTE|STUDENT/.test(raw);
    return isStudent
      ? { membershipCategory: "ESTUDIANTE", variant: "STUDENT" }
      : { membershipCategory: "ACTIVO", variant: "STANDARD" };
  }

  private async findTariff(year: number, identity: LocalIdentity, membershipType: string | null): Promise<QuotaTariffSnapshot | null> {
    const { membershipCategory, variant } = await this.resolveTariffCategory(identity, membershipType ?? "A");
    const exact = await this.db.quotaTariff.findFirst({
      where: { year, membershipCategory, variant, status: "ACTIVE" },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    });
    const row = exact ?? await this.db.quotaTariff.findFirst({
      where: { year: { lte: year }, membershipCategory, variant, status: "ACTIVE" },
      orderBy: [{ year: "desc" }, { updatedAt: "desc" }, { id: "desc" }],
    });
    if (!row) return null;
    const currency = mapTariffCurrency(row.currency);
    return {
      id: row.id,
      year: row.year,
      membershipCategory: row.membershipCategory,
      variant: row.variant,
      amount: row.amount.toFixed(2),
      currency,
      source: row.source,
      status: row.status,
      fallback: !exact,
    };
  }

  private async requireTariff(year: number, identity: LocalIdentity, membershipType: string | null): Promise<QuotaTariffSnapshot> {
    const tariff = await this.findTariff(year, identity, membershipType);
    if (!tariff) {
      throw new LocalQuotaCreationError(
        `No existe tarifa institucional activa para el año ${year}. No se puede crear la cuota sin tarifa aprobada.`,
        "TARIFF_NOT_FOUND",
        409,
      );
    }
    return tariff;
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

  private parseAnnualities(rawInput: unknown): ParsedAnnualities {
    const parsed = annualitiesSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new LocalQuotaCreationError(
        "La solicitud de anualidades requiere clave de idempotencia y años válidos (lista o rango).",
        "INVALID_INPUT",
        400,
      );
    }
    return parsed.data;
  }

  private replayOrConflict(existing: ExistingQuota, idempotencyKey: string): { quota: ExistingQuota; idempotent: boolean } {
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

function expandYears(parsed: ParsedAnnualities): number[] {
  const years = new Set<number>();
  if (parsed.years) for (const year of parsed.years) years.add(year);
  if (parsed.fromYear != null || parsed.toYear != null) {
    if (parsed.fromYear == null || parsed.toYear == null || parsed.fromYear > parsed.toYear) {
      throw new LocalQuotaCreationError("El rango de años es inválido.", "INVALID_INPUT", 400);
    }
    for (let year = parsed.fromYear; year <= parsed.toYear; year += 1) years.add(year);
  }
  const sorted = [...years].sort((a, b) => a - b);
  if (sorted.length === 0) throw new LocalQuotaCreationError("Seleccione al menos una anualidad.", "INVALID_INPUT", 400);
  if (sorted.length > MAX_BATCH_ANNUALITIES) {
    throw new LocalQuotaCreationError(`El lote excede el máximo técnico de ${MAX_BATCH_ANNUALITIES} anualidades.`, "INVALID_INPUT", 400);
  }
  return sorted;
}

function derivePerYearKey(batchKey: string, year: number): string {
  return sha256(`${batchKey}|${year}`).slice(0, 40);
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

function mapTariffCurrency(value: string): string {
  const normalized = value.trim().toUpperCase();
  if (normalized === "USD" || normalized === "US$") return "US$";
  if (normalized === "PEN" || normalized === "S/") return "S/";
  throw new LocalQuotaCreationError(`La tarifa institucional tiene una moneda no soportada (${value}).`, "CURRENCY_MISMATCH", 400);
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

function extractTariffSnapshot(reference: Prisma.JsonValue | null): QuotaTariffSnapshot | null {
  if (!reference || typeof reference !== "object" || Array.isArray(reference)) return null;
  const value = (reference as Record<string, unknown>).tariff;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.year !== "number" || typeof record.amount !== "string" || typeof record.currency !== "string") return null;
  return {
    id: typeof record.id === "number" ? record.id : null,
    year: record.year,
    membershipCategory: typeof record.membershipCategory === "string" ? record.membershipCategory : "",
    variant: typeof record.variant === "string" ? record.variant : "",
    amount: record.amount,
    currency: record.currency,
    source: typeof record.source === "string" ? record.source : "",
    status: typeof record.status === "string" ? record.status : "",
    ...(typeof record.fallback === "boolean" ? { fallback: record.fallback } : {}),
  };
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
