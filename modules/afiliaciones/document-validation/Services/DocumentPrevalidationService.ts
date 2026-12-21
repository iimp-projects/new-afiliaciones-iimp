import { createHash } from "crypto";
import type { DocumentAiConfig } from "@/lib/config/env";
import { S3StorageService } from "@/modules/shared/Services/S3StorageService";
import type { DocumentExtraction } from "../Models/DocumentExtraction";
import type {
  DocumentPrevalidationAdminDTO,
  DocumentPrevalidationRecoveryCandidateDTO,
  DocumentPrevalidationRevalidationResultDTO,
  DocumentPrevalidationResponse,
  PrevalidationResultStatus,
  RuleEvaluationDTO,
  RuleStatus,
} from "../Models/DocumentPrevalidationDTO";
import {
  DOCUMENT_EXTRACTION_SCHEMA_VERSION,
  DOCUMENT_PROMPT_VERSION,
} from "../Prompts/AcademicDocumentPrompt";
import {
  DocumentPrevalidationRepository,
  PrevalidationInProgressError,
  type CompleteAnalysisInput,
  type CreateProcessingInput,
  type CurrentVersionAnalysisQuery,
  type DocumentApplicationContext,
  type RecoveryCandidateQuery,
  type RecoveryCandidateRecord,
  type ReusableExtractionQuery,
  type ReusableExtractionResult,
  type RevalidationAuditInput,
  type StoredPrevalidationDocument,
} from "../Repositories/DocumentPrevalidationRepository";
import {
  AcademicDocumentFileError,
  validateAcademicDocumentFile,
} from "../Validators/AcademicDocumentFileValidator";
import {
  evaluateAcademicDocument,
  ACADEMIC_DOCUMENT_RULES_VERSION,
} from "./AcademicDocumentRules";
import {
  resolveCurrentAcademicPeriod,
  type AcademicValidityPolicy,
} from "./AcademicCalendarPolicy";
import {
  DocumentExtractionError,
  GeminiDocumentAIExtractor,
  type AcademicDocumentExtractor,
  type ExtractionMeta,
} from "./DocumentAIExtractor";

export type DocumentPrevalidationErrorCode =
  | "APPLICATION_NOT_FOUND"
  | "NOT_STUDENT"
  | "APPLICATION_NOT_EDITABLE"
  | "PREVALIDATION_IN_PROGRESS"
  | "STORAGE_ERROR"
  | "PREVALIDATION_NOT_FOUND"
  | "SOURCE_FILE_NOT_AVAILABLE"
  | "APPLICATION_FINALIZED"
  | "INVALID_REVALIDATION"
  | "REVALIDATION_FAILED";

export class DocumentPrevalidationServiceError extends Error {
  public constructor(
    public readonly code: DocumentPrevalidationErrorCode,
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "DocumentPrevalidationServiceError";
  }
}

export interface PrevalidateDocumentInput {
  readonly applicationId: number;
  readonly buffer: Buffer;
  readonly fileName: string;
  readonly mimeType: string;
}

export interface RevalidateStoredDocumentInput {
  readonly applicationId: number;
  readonly prevalidationId: string;
  readonly actorUserId?: number | null;
  readonly trigger?: "ADMIN_UI" | "RECOVERY_SCRIPT";
}

export interface DocumentPrevalidationRepositoryPort {
  findApplicationContext(applicationId: number): Promise<DocumentApplicationContext | null>;
  createProcessingLocked(input: CreateProcessingInput): Promise<string>;
  findReusableExtraction(query: ReusableExtractionQuery): Promise<ReusableExtractionResult | null>;
  findStoredDocument(applicationId: number, prevalidationId: string): Promise<StoredPrevalidationDocument | null>;
  findCurrentVersionAnalysis(query: CurrentVersionAnalysisQuery): Promise<StoredPrevalidationDocument | null>;
  findRecoveryCandidates(query: RecoveryCandidateQuery): Promise<RecoveryCandidateRecord[]>;
  completeAnalysis(id: string, input: CompleteAnalysisInput): Promise<void>;
  markTechnicalError(
    id: string,
    errorCode: string,
    durationMs: number,
    audit?: RevalidationAuditInput,
  ): Promise<void>;
}

interface ServiceDependencies {
  readonly repository?: DocumentPrevalidationRepositoryPort;
  readonly storage?: Pick<S3StorageService, "uploadFile" | "getObjectBuffer">;
  readonly extractor?: AcademicDocumentExtractor;
  readonly now?: () => Date;
}

interface AnalyzeDocumentInput {
  readonly context: DocumentApplicationContext;
  readonly applicationId: number;
  readonly buffer: Buffer;
  readonly fileName: string;
  readonly mimeType: string;
  readonly existingFileUrl: string | null;
  readonly revalidation: {
    readonly source: StoredPrevalidationDocument;
    readonly actorUserId: number | null;
    readonly trigger: "ADMIN_UI" | "RECOVERY_SCRIPT";
  } | null;
}

interface AnalyzeDocumentResult {
  readonly response: DocumentPrevalidationResponse;
  readonly rowId: string | null;
}

const TECHNICAL_ERROR_MESSAGE = "No fue posible completar la revisión automática en este momento. Puedes continuar con la revisión administrativa de tu documento.";
const MAX_WARNINGS = 20;
const UNREADABLE_RULE = "No se pudo interpretar la evaluación previa.";

function technicalResponse(input: {
  file: DocumentPrevalidationResponse["file"];
  durationMs: number;
}): DocumentPrevalidationResponse {
  return {
    status: "TECHNICAL_ERROR",
    message: TECHNICAL_ERROR_MESSAGE,
    result: null,
    rules: [],
    warnings: [],
    extraction: null,
    file: input.file,
    analyzedAt: null,
    durationMs: input.durationMs,
    cacheHit: false,
  };
}

function extractionSummary(extraction: DocumentExtraction): DocumentPrevalidationResponse["extraction"] {
  return {
    tipoDocumento: extraction.tipo_documento,
    universidad: extraction.universidad,
    carrera: extraction.carrera,
    cicloAcademico: extraction.ciclo_academico,
    periodoAcademico: extraction.periodo_academico,
    fechaEmision: extraction.fecha_emision,
    condicionEstudiantilActual: extraction.condicion_estudiantil_actual,
  };
}

function resultMessage(result: PrevalidationResultStatus, rules: DocumentPrevalidationResponse["rules"]): string {
  if (result === "PREVALIDATED") {
    return "Tu documento cumple con los requisitos documentales verificados automáticamente. El Área de Asociados continuará con la evaluación de tu solicitud.";
  }
  if (result === "NEEDS_REVIEW") {
    return "No hemos podido verificar automáticamente todos los datos de tu documento. Puedes continuar; el Área de Asociados revisará tu documento.";
  }
  const failed = rules.filter((item) => item.status === "FAIL");
  const typeFailure = failed.find((item) => item.code === "R01");
  if (typeFailure) {
    return `${typeFailure.message} Para continuar, adjunta una constancia de estudios, carta de presentación universitaria o certificado de estudios vigente emitido por tu universidad.`;
  }
  const validityFailure = failed.find((item) => item.code === "R06");
  if (validityFailure) {
    return `${validityFailure.message} Puedes reemplazar el documento antes de continuar.`;
  }
  return `${failed.map((item) => item.message).join(" ")} Puedes reemplazar el documento antes de continuar.`;
}

function parseRuleStatus(value: unknown): RuleStatus | null {
  return value === "PASS" || value === "FAIL" || value === "UNKNOWN" || value === "NOT_APPLICABLE"
    ? value
    : null;
}

function parseRules(value: unknown): RuleEvaluationDTO[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const record = item as Record<string, unknown>;
    const status = parseRuleStatus(record.status);
    if (
      typeof record.code !== "string"
      || typeof record.label !== "string"
      || typeof record.message !== "string"
      || !status
    ) {
      return [];
    }
    return [{
      code: record.code as RuleEvaluationDTO["code"],
      label: record.label,
      status,
      message: record.message,
    }];
  });
}

function parseWarnings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function diffRules(
  previousRules: unknown,
  currentRules: RuleEvaluationDTO[],
): DocumentPrevalidationRevalidationResultDTO["changedRules"] {
  const previousByCode = new Map(parseRules(previousRules).map((rule) => [rule.code, rule]));
  return currentRules.flatMap((rule) => {
    const previous = previousByCode.get(rule.code);
    const previousStatus = previous?.status ?? "NOT_APPLICABLE";
    if (previousStatus === rule.status) return [];
    return [{
      code: rule.code,
      label: rule.label,
      previousStatus,
      currentStatus: rule.status,
      previousMessage: previous?.message ?? UNREADABLE_RULE,
      currentMessage: rule.message,
    }];
  });
}

function rowToAdminDTO(row: StoredPrevalidationDocument): DocumentPrevalidationAdminDTO {
  return {
    id: row.id,
    fileUrl: row.fileUrl,
    fileName: row.fileName,
    fileHash: row.fileHash,
    status: row.status,
    result: row.result,
    extraction: row.extraction as unknown as DocumentPrevalidationAdminDTO["extraction"],
    rules: parseRules(row.rules),
    warnings: parseWarnings(row.warnings),
    modelUsed: row.modelUsed,
    modelVersion: row.modelVersion,
    rulesVersion: row.rulesVersion,
    promptVersion: row.promptVersion,
    extractionSchemaVersion: row.extractionSchemaVersion,
    durationMs: row.durationMs,
    cacheHit: row.cacheHit,
    errorCode: row.errorCode,
    analyzedAt: row.analyzedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function isLegacyR06Observed(row: RecoveryCandidateRecord): boolean {
  const r06 = parseRules(row.rules).find((rule) => rule.code === "R06");
  if (!r06 || r06.status !== "FAIL") return false;
  const extraction = row.extraction && typeof row.extraction === "object"
    ? row.extraction as Record<string, unknown>
    : null;
  const missingPeriod = extraction ? extraction.periodo_academico === null || extraction.periodo_academico === undefined : false;
  return /periodo acad[eé]mico|vigencia/i.test(r06.message) || missingPeriod;
}

/**
 * Orquesta validación técnica del archivo, caché por hash, extracción con IA,
 * reglas deterministas y persistencia de trazabilidad. No aprueba afiliaciones
 * ni emite decisiones administrativas.
 */
export class DocumentPrevalidationService {
  private readonly repository: DocumentPrevalidationRepositoryPort;
  private readonly storage: Pick<S3StorageService, "uploadFile" | "getObjectBuffer">;
  private readonly extractor: AcademicDocumentExtractor;
  private readonly now: () => Date;

  public constructor(
    private readonly config: DocumentAiConfig,
    dependencies: ServiceDependencies = {},
  ) {
    this.repository = dependencies.repository ?? new DocumentPrevalidationRepository();
    this.storage = dependencies.storage ?? new S3StorageService();
    this.extractor = dependencies.extractor ?? new GeminiDocumentAIExtractor(config);
    this.now = dependencies.now ?? (() => new Date());
  }

  public async execute(input: PrevalidateDocumentInput): Promise<DocumentPrevalidationResponse> {
    const context = await this.repository.findApplicationContext(input.applicationId);
    if (!context) {
      throw new DocumentPrevalidationServiceError("APPLICATION_NOT_FOUND", "La solicitud no está disponible.", 404);
    }
    if (context.affiliateType !== "STUDENT") {
      throw new DocumentPrevalidationServiceError("NOT_STUDENT", "La prevalidación solo aplica a Asociado Estudiante.", 409);
    }
    if (context.status !== "DRAFT" && context.status !== "OBSERVED") {
      throw new DocumentPrevalidationServiceError("APPLICATION_NOT_EDITABLE", "La solicitud ya no admite cambios documentales.", 409);
    }

    await this.validateFile(input.buffer, input.mimeType);
    const result = await this.analyzeDocument({
      context,
      applicationId: input.applicationId,
      buffer: input.buffer,
      fileName: input.fileName,
      mimeType: input.mimeType,
      existingFileUrl: null,
      revalidation: null,
    });
    return result.response;
  }

  /**
   * Reevalúa un documento ya almacenado reutilizando el archivo original de S3.
   * Conserva el análisis anterior, crea una nueva fila con las versiones vigentes
   * y registra la auditoría del actor. No modifica el estado de la afiliación.
   */
  public async revalidateStored(
    input: RevalidateStoredDocumentInput,
  ): Promise<DocumentPrevalidationRevalidationResultDTO> {
    const context = await this.repository.findApplicationContext(input.applicationId);
    if (!context) {
      throw new DocumentPrevalidationServiceError("APPLICATION_NOT_FOUND", "La solicitud no está disponible.", 404);
    }
    if (context.affiliateType !== "STUDENT") {
      throw new DocumentPrevalidationServiceError("NOT_STUDENT", "La prevalidación solo aplica a Asociado Estudiante.", 409);
    }
    if (context.status === "COMPLETED" || context.status === "REJECTED") {
      throw new DocumentPrevalidationServiceError(
        "APPLICATION_FINALIZED",
        "La afiliación ya se encuentra cerrada o resuelta; no se revalidan sus documentos.",
        409,
      );
    }

    const source = await this.repository.findStoredDocument(input.applicationId, input.prevalidationId);
    if (!source) {
      throw new DocumentPrevalidationServiceError("PREVALIDATION_NOT_FOUND", "El análisis documental indicado no existe.", 404);
    }
    if (source.status === "PROCESSING") {
      throw new DocumentPrevalidationServiceError(
        "PREVALIDATION_IN_PROGRESS",
        "Ya existe una revalidación en curso para este documento.",
        409,
      );
    }
    if (source.status !== "COMPLETED" && source.status !== "TECHNICAL_ERROR") {
      throw new DocumentPrevalidationServiceError(
        "INVALID_REVALIDATION",
        "El documento no tiene un análisis previo reutilizable.",
        409,
      );
    }

    const actorUserId = input.actorUserId ?? null;
    const trigger = input.trigger ?? "ADMIN_UI";
    const isCurrentSource = source.status === "COMPLETED"
      && source.result !== null
      && source.promptVersion === DOCUMENT_PROMPT_VERSION
      && source.extractionSchemaVersion === DOCUMENT_EXTRACTION_SCHEMA_VERSION
      && source.rulesVersion === ACADEMIC_DOCUMENT_RULES_VERSION;
    if (isCurrentSource) {
      return {
        previous: rowToAdminDTO(source),
        current: rowToAdminDTO(source),
        changedRules: [],
        resultChanged: false,
        reused: true,
        executedByUserId: null,
        executedAt: (source.analyzedAt ?? source.createdAt).toISOString(),
      };
    }

    const existingCurrent = await this.repository.findCurrentVersionAnalysis({
      applicationId: input.applicationId,
      fileHash: source.fileHash,
      promptVersion: DOCUMENT_PROMPT_VERSION,
      extractionSchemaVersion: DOCUMENT_EXTRACTION_SCHEMA_VERSION,
      rulesVersion: ACADEMIC_DOCUMENT_RULES_VERSION,
      afterCreatedAt: source.createdAt,
      excludeId: source.id,
    });
    if (existingCurrent && existingCurrent.status === "COMPLETED" && existingCurrent.result) {
      return {
        previous: rowToAdminDTO(source),
        current: rowToAdminDTO(existingCurrent),
        changedRules: diffRules(source.rules, parseRules(existingCurrent.rules)),
        resultChanged: source.result !== existingCurrent.result,
        reused: true,
        executedByUserId: null,
        executedAt: (existingCurrent.analyzedAt ?? existingCurrent.createdAt).toISOString(),
      };
    }

    let buffer: Buffer;
    try {
      buffer = await this.storage.getObjectBuffer(
        source.fileUrl,
        [`afiliaciones/applications/${input.applicationId}`],
      );
    } catch {
      throw new DocumentPrevalidationServiceError(
        "SOURCE_FILE_NOT_AVAILABLE",
        "El archivo original ya no está disponible en el almacenamiento. Solicita al postulante que adjunte el documento nuevamente.",
        409,
      );
    }

    const downloadedHash = createHash("sha256").update(buffer).digest("hex");
    if (source.fileHash && downloadedHash !== source.fileHash) {
      throw new DocumentPrevalidationServiceError(
        "INVALID_REVALIDATION",
        "El archivo almacenado no coincide con el documento analizado originalmente.",
        409,
      );
    }

    await this.validateFile(buffer, source.mimeType);
    const analysis = await this.analyzeDocument({
      context,
      applicationId: input.applicationId,
      buffer,
      fileName: source.fileName,
      mimeType: source.mimeType,
      existingFileUrl: source.fileUrl,
      revalidation: { source, actorUserId, trigger },
    });

    const currentRow = analysis.rowId
      ? await this.repository.findStoredDocument(input.applicationId, analysis.rowId)
      : null;
    if (!currentRow) {
      throw new DocumentPrevalidationServiceError(
        "REVALIDATION_FAILED",
        "No fue posible persistir el resultado de la revalidación.",
        500,
      );
    }

    return {
      previous: rowToAdminDTO(source),
      current: rowToAdminDTO(currentRow),
      changedRules: diffRules(source.rules, parseRules(currentRow.rules)),
      resultChanged: source.result !== currentRow.result,
      reused: false,
      executedByUserId: actorUserId,
      executedAt: (currentRow.analyzedAt ?? currentRow.createdAt).toISOString(),
    };
  }

  /**
   * Lista documentos observados por R06 generados con versiones anteriores.
   * Solo lectura: no modifica registros ni llama al proveedor de IA.
   */
  public async listRecoveryCandidates(limit = 50): Promise<DocumentPrevalidationRecoveryCandidateDTO[]> {
    const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 200);
    const rows = await this.repository.findRecoveryCandidates({
      promptVersion: DOCUMENT_PROMPT_VERSION,
      extractionSchemaVersion: DOCUMENT_EXTRACTION_SCHEMA_VERSION,
      rulesVersion: ACADEMIC_DOCUMENT_RULES_VERSION,
      limit: Math.min(safeLimit * 5, 1000),
    });
    return rows.filter(isLegacyR06Observed).slice(0, safeLimit).map((row) => ({
      applicationId: row.applicationId,
      prevalidationId: row.id,
      fileName: row.fileName,
      result: row.result,
      promptVersion: row.promptVersion,
      extractionSchemaVersion: row.extractionSchemaVersion,
      rulesVersion: row.rulesVersion,
      analyzerMessage: parseRules(row.rules).find((rule) => rule.code === "R06")?.message ?? "",
      analyzedAt: row.analyzedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  private async validateFile(buffer: Buffer, mimeType: string): Promise<void> {
    await validateAcademicDocumentFile(buffer, mimeType, {
      maxBytes: this.config.maxFileBytes,
      maxPages: this.config.maxPages,
      maxImageDimension: this.config.maxImageDimension,
    });
  }

  private buildAudit(
    input: AnalyzeDocumentInput,
    changedRules: DocumentPrevalidationRevalidationResultDTO["changedRules"],
  ): RevalidationAuditInput | undefined {
    if (!input.revalidation) return undefined;
    return {
      applicationId: input.applicationId,
      actorUserId: input.revalidation.actorUserId,
      trigger: input.revalidation.trigger,
      promptVersion: DOCUMENT_PROMPT_VERSION,
      extractionSchemaVersion: DOCUMENT_EXTRACTION_SCHEMA_VERSION,
      rulesVersion: ACADEMIC_DOCUMENT_RULES_VERSION,
      previous: {
        id: input.revalidation.source.id,
        result: input.revalidation.source.result,
        promptVersion: input.revalidation.source.promptVersion,
        extractionSchemaVersion: input.revalidation.source.extractionSchemaVersion,
        rulesVersion: input.revalidation.source.rulesVersion,
      },
      changedRules,
    };
  }

  private async analyzeDocument(input: AnalyzeDocumentInput): Promise<AnalyzeDocumentResult> {
    const startedAt = Date.now();
    const fileHash = createHash("sha256").update(input.buffer).digest("hex");
    const fileName = input.fileName.slice(0, 250) || "constancia.pdf";
    let extraction: DocumentExtraction | null = null;
    let cachedFileUrl: string | null = null;
    let cacheHit = false;

    // La caché se consulta antes de subir el archivo: si el mismo contenido ya
    // fue extraído con el mismo modelo/esquema/prompt, se reutiliza tanto la
    // extracción como la referencia de S3 y no se vuelve a llamar a Gemini.
    try {
      const reusable = await this.repository.findReusableExtraction({
        applicationId: input.applicationId,
        fileHash,
        model: this.config.model,
        extractionSchemaVersion: DOCUMENT_EXTRACTION_SCHEMA_VERSION,
        promptVersion: DOCUMENT_PROMPT_VERSION,
        maxAgeMs: this.config.cacheTtlMs,
      });
      if (reusable) {
        extraction = reusable.extraction;
        cachedFileUrl = reusable.fileUrl;
        cacheHit = true;
      }
    } catch {
      console.error("[DocumentPrevalidation] No se pudo consultar la caché de extracción:", {
        applicationId: input.applicationId,
      });
    }

    let fileUrl: string;
    if (input.existingFileUrl) {
      fileUrl = input.existingFileUrl;
    } else if (cachedFileUrl) {
      fileUrl = cachedFileUrl;
    } else {
      try {
        fileUrl = await this.storage.uploadFile(
          input.buffer,
          fileName,
          input.mimeType,
          `afiliaciones/applications/${input.applicationId}/education-documents`,
        );
      } catch {
        throw new DocumentPrevalidationServiceError("STORAGE_ERROR", "No se pudo almacenar el documento.", 502);
      }
    }

    const sizeBytes = input.buffer.length;
    const file = {
      url: fileUrl,
      name: fileName,
      type: input.mimeType,
      sizeBytes,
    };
    const staleMs = Math.max(this.config.timeoutMs * 2, 120_000);

    let rowId: string | null = null;
    try {
      rowId = await this.repository.createProcessingLocked({
        applicationId: input.applicationId,
        fileUrl,
        fileName,
        mimeType: input.mimeType,
        sizeBytes,
        fileHash,
        extractionSchemaVersion: DOCUMENT_EXTRACTION_SCHEMA_VERSION,
        promptVersion: DOCUMENT_PROMPT_VERSION,
        rulesVersion: ACADEMIC_DOCUMENT_RULES_VERSION,
        staleMs,
      });
    } catch (error) {
      if (error instanceof PrevalidationInProgressError) {
        throw new DocumentPrevalidationServiceError(
          "PREVALIDATION_IN_PROGRESS",
          "Ya estamos revisando este documento. Espera unos segundos antes de reintentar.",
          409,
        );
      }
      console.error("[DocumentPrevalidation] No se pudo registrar el inicio del análisis:", {
        applicationId: input.applicationId,
      });
    }

    const extractionStartedAt = Date.now();
    let extractionMeta: ExtractionMeta | null = null;

    if (!extraction) {
      try {
        const result = await this.extractor.extract({ buffer: input.buffer, mimeType: input.mimeType });
        extraction = result.extraction;
        extractionMeta = result.meta;
      } catch (error) {
        const code = error instanceof DocumentExtractionError ? error.code : "NETWORK";
        const durationMs = Date.now() - startedAt;
        if (rowId) {
          try {
            const audit = this.buildAudit(input, []);
            if (audit) await this.repository.markTechnicalError(rowId, code, durationMs, audit);
            else await this.repository.markTechnicalError(rowId, code, durationMs);
          } catch {
            console.error("[DocumentPrevalidation] No se pudo registrar el error técnico:", { code });
          }
        }
        console.error("[DocumentPrevalidation] Extracción no completada:", { code });
        return { response: technicalResponse({ file, durationMs }), rowId };
      }
    }
    const extractionMs = cacheHit ? 0 : Date.now() - extractionStartedAt;

    const referenceDate = this.now();
    const currentPeriod = resolveCurrentAcademicPeriod(referenceDate, this.config.currentAcademicPeriod);
    if (!currentPeriod) {
      if (rowId) {
        try {
          const audit = this.buildAudit(input, []);
          if (audit) {
            await this.repository.markTechnicalError(
              rowId,
              "CONFIGURATION",
              Date.now() - startedAt,
              audit,
            );
          } else {
            await this.repository.markTechnicalError(rowId, "CONFIGURATION", Date.now() - startedAt);
          }
        } catch {
          console.error("[DocumentPrevalidation] No se pudo registrar el error de configuración.");
        }
      }
      return { response: technicalResponse({ file, durationMs: Date.now() - startedAt }), rowId };
    }
    const validityPolicy: AcademicValidityPolicy = {
      currentPeriod,
      maxPreviousSemesters: this.config.maxAcademicAgeSemesters,
      maxDocumentAgeDays: this.config.maxDocumentAgeDays,
      referenceDate,
    };

    const rulesStartedAt = Date.now();
    const evaluation = evaluateAcademicDocument({
      extraction,
      applicant: input.context.applicant,
      validityPolicy,
    });
    const rulesMs = Date.now() - rulesStartedAt;
    const durationMs = Date.now() - startedAt;
    const changedRules = input.revalidation
      ? diffRules(input.revalidation.source.rules, evaluation.rules)
      : [];

    if (rowId) {
      try {
        await this.repository.completeAnalysis(rowId, {
          result: evaluation.result,
          extraction,
          applicantContext: input.context.applicant,
          rules: evaluation.rules,
          warnings: evaluation.warnings.slice(0, MAX_WARNINGS),
          modelUsed: extractionMeta?.model ?? this.config.model,
          modelVersion: extractionMeta?.modelVersion ?? null,
          tokenUsage: extractionMeta ? { ...extractionMeta.usage } : null,
          attempts: extractionMeta?.attempts ?? null,
          extractionSchemaVersion: extractionMeta?.schemaVersion ?? DOCUMENT_EXTRACTION_SCHEMA_VERSION,
          promptVersion: extractionMeta?.promptVersion ?? DOCUMENT_PROMPT_VERSION,
          rulesVersion: ACADEMIC_DOCUMENT_RULES_VERSION,
          durationMs,
          extractionMs,
          rulesMs,
          cacheHit,
          revalidationAudit: this.buildAudit(input, changedRules),
        });
      } catch {
        console.error("[DocumentPrevalidation] El análisis no pudo persistirse:", {
          applicationId: input.applicationId,
          result: evaluation.result,
        });
      }
    }

    return {
      rowId,
      response: {
        status: evaluation.result,
        message: resultMessage(evaluation.result, evaluation.rules),
        result: evaluation.result,
        rules: evaluation.rules,
        warnings: evaluation.warnings.slice(0, MAX_WARNINGS),
        extraction: extractionSummary(extraction),
        file,
        analyzedAt: this.now().toISOString(),
        durationMs,
        cacheHit,
      },
    };
  }
}

export { AcademicDocumentFileError };
