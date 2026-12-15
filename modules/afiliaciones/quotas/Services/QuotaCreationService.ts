import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { AssociatesApiClient } from "@/modules/afiliaciones/associates-integration/Clients/AssociatesApiClient";
import { AssociatesApiError } from "@/modules/afiliaciones/associates-integration/Clients/AssociatesApiError";
import { AssociatesApiConfigurationError, getAssociatesApiConfig } from "@/modules/afiliaciones/associates-integration/Config/AssociatesApiConfig";
import { PrismaQuotaRepository } from "../Repositories/PrismaQuotaRepository";
import { PrismaQuotaSyncItemRepository } from "../Repositories/PrismaQuotaSyncItemRepository";
import { PrismaQuotaSyncRepository } from "../Repositories/PrismaQuotaSyncRepository";
import { PrismaQuotaUniverseRepository } from "../Repositories/PrismaQuotaUniverseRepository";
import { QuotaIngestionService } from "./QuotaIngestionService";
import { QuotaSieClient } from "./QuotaSieClient";
import { QuotaSyncService } from "./QuotaSyncService";
import { QuotaUniverseService } from "./QuotaUniverseService";
import { PostgresQuotaSyncLock } from "./PostgresQuotaSyncLock";
import { QuotaSyncLockedError } from "./QuotaSyncLock";
import { assertQuotaCreationEnabled } from "../Config/QuotaCreationConfig";
import { getQuotaCreationSource, type QuotaSource } from "../Config/QuotaSourceConfig";
import { LocalQuotaCreationError, LocalQuotaCreationService } from "./LocalQuotaCreationService";
import type { QuotaAnnualitiesCreateResult, QuotaAnnualitiesPreview, QuotaCreationErrorCode, QuotaCreationPreview, QuotaCreationResult, SieQuotaPreview } from "../Models/QuotaCreation";

export class QuotaCreationError extends Error {
  public constructor(
    message: string,
    public readonly code: QuotaCreationErrorCode,
    public readonly status: 400 | 403 | 404 | 409 | 429 | 502 | 503,
  ) {
    super(message);
    this.name = "QuotaCreationError";
  }
}

const idempotencySchema = z.object({
  idempotencyKey: z.string().trim().min(16).max(80).regex(/^[A-Za-z0-9_-]+$/),
}).strict();

type Actor = { id: number };
type Db = typeof prisma;
type SieCreationClient = Pick<AssociatesApiClient, "previewNewQuota" | "createNewQuota" | "getAssociateState" | "getAssociateStateForQuotas">;

type Dependencies = {
  db?: Db;
  client?: SieCreationClient;
  sync?: Pick<QuotaSyncService, "run"> | null;
  enabled?: () => boolean;
  source?: () => QuotaSource;
  local?: LocalQuotaCreationService;
};

type LocalIdentity = {
  personId: number;
  fullName: string;
  documentType: string;
  documentNumber: string;
  institutionalCode: string;
  categoryCode: string | null;
};

export class QuotaCreationService {
  private readonly db: Db;
  private readonly injectedClient: SieCreationClient | null;
  private readonly injectedSync: Pick<QuotaSyncService, "run"> | null | undefined;
  private readonly enabled: () => boolean;
  private readonly source: () => QuotaSource;
  private readonly local: LocalQuotaCreationService;
  private clientInstance: SieCreationClient | null = null;
  private syncInstance: Pick<QuotaSyncService, "run"> | null | undefined;

  public constructor(dependencies: Dependencies = {}) {
    this.db = dependencies.db ?? prisma;
    this.injectedClient = dependencies.client ?? null;
    this.injectedSync = dependencies.sync;
    this.enabled = dependencies.enabled ?? (() => {
      try { assertQuotaCreationEnabled(); return true; } catch { return false; }
    });
    this.source = dependencies.source ?? (() => getQuotaCreationSource());
    this.local = dependencies.local ?? new LocalQuotaCreationService(this.db);
  }

  public async preview(personId: number): Promise<QuotaCreationPreview> {
    this.assertEnabled();
    if (this.isLocalSource()) return this.runLocal(() => this.local.preview(personId));
    const identity = await this.resolveIdentity(personId);
    const preview = await this.safePreview(identity.institutionalCode);
    return { identity: toPreviewIdentity(identity, preview), preview, source: "SIE" };
  }

  /**
   * ADVANCE-QUOTAS-IMPLEMENTATION-02: la creación de anualidades es local en
   * PostgreSQL. Nunca llama a los servicios de creación de cuotas del SIE.
   */
  public async previewAnnualities(personId: number, rawInput: unknown): Promise<QuotaAnnualitiesPreview> {
    this.assertEnabled();
    return this.runLocal(() => this.local.previewAnnualities(personId, rawInput));
  }

  public async createAnnualities(personId: number, actor: Actor, rawInput: unknown, correlationId: string): Promise<QuotaAnnualitiesCreateResult> {
    this.assertEnabled();
    return this.runLocal(() => this.local.createAnnualities(personId, actor, rawInput, correlationId));
  }

  public async create(personId: number, actor: Actor, rawInput: unknown, correlationId: string): Promise<QuotaCreationResult> {
    this.assertEnabled();
    if (this.isLocalSource()) return this.createLocal(personId, actor, rawInput, correlationId);
    const parsed = idempotencySchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new QuotaCreationError("La solicitud no contiene una clave de idempotencia válida.", "INVALID_INPUT", 400);
    }
    const identity = await this.resolveIdentity(personId);
    let current: SieQuotaPreview | null = null;
    try {
      current = await this.safePreview(identity.institutionalCode);
    } catch {
      current = null;
    }

    let quota: SieQuotaPreview;
    try {
      quota = await this.getClient().createNewQuota(identity.institutionalCode, {
        idempotencyKey: parsed.data.idempotencyKey,
        ...(current?.puede ? {
          esperadoInicio: current.inicio ?? undefined,
          esperadoFin: current.fin ?? undefined,
          esperadoAnio: current.anio ?? undefined,
          esperadoImporte: current.importe ?? undefined,
          esperadaMoneda: current.moneda ?? undefined,
          esperadoTipo: current.tipo ?? undefined,
        } : {}),
      });
    } catch (error) {
      throw mapSieCreateError(error);
    }

    const preview: QuotaCreationPreview = { identity: toPreviewIdentity(identity, quota), preview: quota };
    const sync = await this.syncAfterCreate(personId, actor, correlationId);
    await this.audit(personId, actor, correlationId, identity.institutionalCode, quota, sync.status);

    return {
      ...preview,
      source: "SIE",
      idempotent: quota.idempotente,
      syncStatus: sync.status,
      syncMessage: sync.message,
      message: quota.idempotente
        ? "SIE confirmó que la cuota ya había sido registrada; no se duplicó."
        : "La cuota fue registrada en SIE.",
    };
  }

  private isLocalSource(): boolean {
    return this.source() === "POSTGRES";
  }

  private async createLocal(personId: number, actor: Actor, rawInput: unknown, correlationId: string): Promise<QuotaCreationResult> {
    return this.runLocal(() => this.local.create(personId, actor, rawInput, correlationId));
  }

  private async runLocal<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (error) {
      if (error instanceof LocalQuotaCreationError) {
        throw new QuotaCreationError(error.message, error.code, error.status);
      }
      throw error;
    }
  }

  private getClient(): SieCreationClient {
    if (!this.clientInstance) this.clientInstance = this.injectedClient ?? new AssociatesApiClient(getAssociatesApiConfig());
    return this.clientInstance;
  }

  private getSync(): Pick<QuotaSyncService, "run"> | null {
    if (this.syncInstance === undefined) {
      this.syncInstance = this.injectedSync === undefined ? buildSyncService(this.getClient()) : this.injectedSync;
    }
    return this.syncInstance;
  }

  private assertEnabled(): void {
    if (!this.enabled()) {
      throw new QuotaCreationError("La creación individual de cuotas está deshabilitada.", "FEATURE_DISABLED", 503);
    }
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
          select: { externalCode: true, linkStatus: true, documentNumber: true, sourceType: true },
        },
      },
    });
    if (!person) throw new QuotaCreationError("El asociado local no existe.", "PERSON_NOT_FOUND", 404);

    const records = person.sieAssociateRecords.filter((record) => record.externalCode.trim());
    const codes = [...new Set(records.map((record) => record.externalCode.trim()))];
    if (codes.length === 0) {
      throw new QuotaCreationError("El asociado no tiene un código institucional SIE verificado.", "MISSING_INSTITUTIONAL_CODE", 409);
    }
    const conflict = records.some((record) => record.linkStatus === "CONFLICT");
    const documentMismatch = records.some((record) => record.documentNumber?.trim() && record.documentNumber.trim() !== person.documentNumber);
    if (codes.length > 1 || conflict || documentMismatch) {
      throw new QuotaCreationError("El asociado tiene más de un código institucional o una identidad SIE inconsistente. Verifica su ficha antes de crear cuotas.", "AMBIGUOUS_INSTITUTIONAL_CODE", 409);
    }

    return {
      personId: person.id,
      fullName: [person.firstName, person.paternalLastName, person.maternalLastName].filter(Boolean).join(" "),
      documentType: person.documentType,
      documentNumber: person.documentNumber,
      institutionalCode: codes[0],
      categoryCode: records[0]?.sourceType?.trim() || null,
    };
  }

  private async safePreview(institutionalCode: string): Promise<SieQuotaPreview> {
    try {
      return await this.getClient().previewNewQuota(institutionalCode);
    } catch (error) {
      throw mapSiePreviewError(error);
    }
  }

  private async syncAfterCreate(personId: number, actor: Actor, correlationId: string): Promise<{ status: "SYNCED" | "PENDING" | "FAILED"; message: string | null }> {
    const sync = this.getSync();
    if (!sync) {
      return { status: "PENDING", message: "La cuota fue registrada en SIE, pero la sincronización local no está configurada." };
    }
    try {
      const result = await sync.run({
        mode: "PERSON",
        personIds: [personId],
        dryRun: false,
        actorUserId: actor.id,
      });
      if (result.report.status === "SUCCEEDED") return { status: "SYNCED", message: null };
      return { status: "PENDING", message: "La cuota fue registrada en SIE, pero la actualización local quedó pendiente." };
    } catch (error) {
      const code = error instanceof QuotaSyncLockedError ? "QUOTA_SYNC_LOCKED" : "QUOTA_SYNC_FAILED";
      console.error("[QuotaCreation] Sincronización posterior pendiente", { correlationId, personId, code });
      return { status: "PENDING", message: "La cuota fue registrada en SIE, pero la actualización local quedó pendiente." };
    }
  }

  private async audit(personId: number, actor: Actor, correlationId: string, institutionalCode: string, quota: SieQuotaPreview, syncStatus: string): Promise<void> {
    try {
      await this.db.auditLog.create({
        data: {
          traceId: correlationId,
          userId: actor.id,
          action: quota.idempotente ? "QUOTA_INDIVIDUAL_CREATE_REPLAYED" : "QUOTA_INDIVIDUAL_CREATE",
          entity: "Person",
          entityId: String(personId),
          newValues: {
            institutionalCode,
            idempotencyKey: quota.idempotencyKey,
            inicio: quota.inicio,
            fin: quota.fin,
            anio: quota.anio,
            importe: quota.importe,
            moneda: quota.moneda,
            tipo: quota.tipo,
            syncStatus,
          },
        },
      });
    } catch (error) {
      console.error("[QuotaCreation] No se pudo registrar la auditoría local.", error);
    }
  }
}

function toPreviewIdentity(identity: LocalIdentity, preview: SieQuotaPreview) {
  return {
    personId: identity.personId,
    fullName: identity.fullName,
    documentType: identity.documentType,
    documentNumber: identity.documentNumber,
    institutionalCode: identity.institutionalCode,
    categoryCode: identity.categoryCode,
    membershipType: preview.tipo,
  };
}

function buildSyncService(client: SieCreationClient): Pick<QuotaSyncService, "run"> | null {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) return null;
  const quotaRepository = new PrismaQuotaRepository();
  const runRepository = new PrismaQuotaSyncRepository();
  const itemRepository = new PrismaQuotaSyncItemRepository();
  const universe = new QuotaUniverseService(new PrismaQuotaUniverseRepository());
  const sie = new QuotaSieClient(client);
  const ingestion = new QuotaIngestionService(quotaRepository, itemRepository);
  return new QuotaSyncService(universe, sie, ingestion, quotaRepository, runRepository, itemRepository, new PostgresQuotaSyncLock(databaseUrl));
}

function mapSiePreviewError(error: unknown): QuotaCreationError {
  if (error instanceof AssociatesApiConfigurationError) {
    return new QuotaCreationError("La integración de cuotas con SIE no está configurada.", "SIE_UNAVAILABLE", 503);
  }
  if (error instanceof AssociatesApiError) {
    if (error.httpStatus === 401 || error.httpStatus === 403) return new QuotaCreationError("SIE rechazó la autenticación técnica para crear cuotas.", "SIE_UNAVAILABLE", 502);
    if (error.httpStatus === 404) return new QuotaCreationError(error.message, "PERSON_NOT_FOUND", 404);
    if (error.httpStatus === 409) return new QuotaCreationError(error.message, "SIE_NOT_ALLOWED", 409);
    if (error.httpStatus === 429) return new QuotaCreationError("SIE limitó temporalmente las solicitudes.", "SIE_UNAVAILABLE", 429);
    if (error.kind === "TIMEOUT" || error.kind === "TRANSPORT_ERROR") return new QuotaCreationError("No se pudo consultar SIE para la vista previa.", "SIE_UNAVAILABLE", 503);
    return new QuotaCreationError("SIE devolvió una respuesta no válida para la vista previa.", "SIE_UNAVAILABLE", 502);
  }
  return new QuotaCreationError("No se pudo preparar la creación de la cuota.", "SIE_UNAVAILABLE", 503);
}

function mapSieCreateError(error: unknown): QuotaCreationError {
  if (error instanceof AssociatesApiConfigurationError) {
    return new QuotaCreationError("La integración de cuotas con SIE no está configurada.", "SIE_UNAVAILABLE", 503);
  }
  if (error instanceof AssociatesApiError) {
    if (error.kind === "TIMEOUT" || error.kind === "TRANSPORT_ERROR" || error.kind === "HTTP_5XX") {
      return new QuotaCreationError("SIE no confirmó el resultado. La operación es incierta: actualiza las cuotas antes de reintentar.", "SIE_OPERATION_UNCERTAIN", 502);
    }
    if (error.httpStatus === 409) return new QuotaCreationError(error.message, "SIE_NOT_ALLOWED", 409);
    if (error.httpStatus === 400) return new QuotaCreationError(error.message, "INVALID_INPUT", 400);
    if (error.httpStatus === 401 || error.httpStatus === 403) return new QuotaCreationError("SIE rechazó la autenticación técnica para crear cuotas.", "SIE_UNAVAILABLE", 502);
    if (error.httpStatus === 429) return new QuotaCreationError("SIE limitó temporalmente las solicitudes.", "SIE_UNAVAILABLE", 429);
    return new QuotaCreationError("SIE devolvió una respuesta no válida al crear la cuota.", "SIE_UNAVAILABLE", 502);
  }
  return new QuotaCreationError("No se pudo crear la cuota en SIE.", "SIE_UNAVAILABLE", 502);
}
