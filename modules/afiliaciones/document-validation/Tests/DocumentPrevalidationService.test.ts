import { createHash } from "crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PDFDocument } from "pdf-lib";
import type { DocumentAiConfig } from "@/lib/config/env";
import type { DocumentExtraction } from "../Models/DocumentExtraction";
import type {
  DocumentApplicationContext,
  RecoveryCandidateRecord,
  StoredPrevalidationDocument,
} from "../Repositories/DocumentPrevalidationRepository";
import { PrevalidationInProgressError } from "../Repositories/DocumentPrevalidationRepository";
import {
  DocumentPrevalidationService,
  DocumentPrevalidationServiceError,
} from "../Services/DocumentPrevalidationService";
import { DocumentExtractionError } from "../Services/DocumentAIExtractor";
import type { AcademicDocumentExtractor } from "../Services/DocumentAIExtractor";

const config: DocumentAiConfig = {
  enabled: true,
  apiKey: "test-key",
  model: "gemini-3.5-flash",
  timeoutMs: 5000,
  maxRetries: 0,
  maxFileBytes: 10 * 1024 * 1024,
  maxPages: 5,
  maxImageDimension: 6000,
  cacheTtlMs: 30 * 24 * 60 * 60 * 1000,
  maxAcademicAgeSemesters: 1,
  maxDocumentAgeDays: 90,
  currentAcademicPeriod: null,
};

const extraction: DocumentExtraction = {
  tipo_documento: "constancia_estudios",
  condicion_estudiantil_actual: true,
  nombre_completo: "ANA MARIA QUISPE FLORES",
  universidad: "UNIVERSIDAD NACIONAL DE SAN ANTONIO ABAD DEL CUSCO",
  carrera: "INGENIERIA DE MINAS",
  ciclo_academico: "8",
  periodo_academico: "2026-II",
  fecha_emision: "10 de octubre de 2026",
  autoridad_emisora: "DIRECTOR DE ESCUELA PROFESIONAL",
  firma_visible: true,
  sello_visible: null,
  documento_completo: true,
  legibilidad: "legible",
  advertencias: [],
};

const context: DocumentApplicationContext = {
  id: 42,
  affiliateType: "STUDENT",
  status: "DRAFT",
  applicant: {
    fullName: "Ana María Quispe Flores",
    universityName: "Universidad Nacional de San Antonio Abad del Cusco",
    careerName: "Ingeniería de Minas",
    declaredCycle: 8,
  },
};

function extractionResult(overrides: Partial<DocumentExtraction> = {}) {
  return {
    extraction: { ...extraction, ...overrides },
    meta: {
      model: "gemini-3.5-flash",
      modelVersion: "gemini-3.5-flash-001",
      promptVersion: "1.0.0",
      schemaVersion: "1.0.0",
      latencyMs: 1200,
      attempts: 1,
      usage: { promptTokens: 100, outputTokens: 20, thoughtTokens: 0, totalTokens: 120 },
    },
  };
}

let pdf: Buffer;

beforeEach(async () => {
  const document = await PDFDocument.create();
  document.addPage();
  pdf = Buffer.from(await document.save());
});

function storedRow(overrides: Partial<StoredPrevalidationDocument> = {}): StoredPrevalidationDocument {
  return {
    id: "row-old",
    applicationId: 42,
    fileUrl: "https://s3.example/constancia.pdf",
    fileName: "constancia.pdf",
    mimeType: "application/pdf",
    sizeBytes: pdf.length,
    fileHash: createHash("sha256").update(pdf).digest("hex"),
    status: "COMPLETED",
    result: "OBSERVED",
    extraction: { ...extraction, periodo_academico: null, condicion_estudiantil_actual: true },
    applicantContext: context.applicant,
    rules: [
      { code: "R01", label: "Tipo de documento", status: "PASS", message: "Documento válido." },
      { code: "R02", label: "Identidad del estudiante", status: "PASS", message: "Nombre coincide." },
      { code: "R03", label: "Universidad", status: "PASS", message: "Universidad coincide." },
      { code: "R04", label: "Carrera profesional", status: "PASS", message: "Carrera coincide." },
      { code: "R05", label: "Ciclo académico", status: "PASS", message: "Ciclo identificado." },
      { code: "R06", label: "Vigencia académica", status: "FAIL", message: "No se identifica el periodo académico que acredite vigencia." },
      { code: "R07", label: "Autoridad y firma", status: "PASS", message: "Firma visible." },
      { code: "R08", label: "Legibilidad e integridad", status: "PASS", message: "Documento legible." },
    ],
    warnings: [],
    modelUsed: "gemini-3.5-flash",
    modelVersion: "gemini-3.5-flash-001",
    tokenUsage: null,
    attempts: 1,
    extractionSchemaVersion: "1.0.0",
    promptVersion: "1.0.0",
    rulesVersion: "1.0.0",
    durationMs: 1000,
    extractionMs: 800,
    rulesMs: 5,
    cacheHit: false,
    errorCode: null,
    analyzedAt: new Date("2026-11-16T12:00:00.000Z"),
    createdAt: new Date("2026-11-16T12:00:00.000Z"),
    ...overrides,
  };
}

function createMocks() {
  const repository = {
    findApplicationContext: vi.fn().mockResolvedValue(context),
    createProcessingLocked: vi.fn().mockResolvedValue("row-1"),
    findReusableExtraction: vi.fn().mockResolvedValue(null),
    findStoredDocument: vi.fn().mockResolvedValue(null),
    findCurrentVersionAnalysis: vi.fn().mockResolvedValue(null),
    findRecoveryCandidates: vi.fn().mockResolvedValue([]),
    completeAnalysis: vi.fn().mockResolvedValue(undefined),
    markTechnicalError: vi.fn().mockResolvedValue(undefined),
  };
  const storage = {
    uploadFile: vi.fn().mockResolvedValue("https://s3.example/constancia.pdf"),
    getObjectBuffer: vi.fn().mockResolvedValue(pdf),
  };
  const extractor: AcademicDocumentExtractor = { extract: vi.fn().mockResolvedValue(extractionResult()) };
  return { repository, storage, extractor };
}

function serviceFor(
  mocks: ReturnType<typeof createMocks>,
  overrides: Partial<DocumentAiConfig> = {},
) {
  return new DocumentPrevalidationService(
    { ...config, ...overrides },
    {
      repository: mocks.repository,
      storage: mocks.storage,
      extractor: mocks.extractor,
      now: () => new Date("2026-11-16T12:00:00.000Z"),
    },
  );
}

function input() {
  return {
    applicationId: 42,
    buffer: pdf,
    fileName: "constancia.pdf",
    mimeType: "application/pdf",
  };
}

describe("DocumentPrevalidationService", () => {
  it("orquesta validación, extracción, reglas y persistencia", async () => {
    const mocks = createMocks();
    const result = await serviceFor(mocks).execute(input());

    expect(result.status).toBe("PREVALIDATED");
    expect(result.file.url).toBe("https://s3.example/constancia.pdf");
    expect(result.rules).toHaveLength(8);
    expect(mocks.storage.uploadFile).toHaveBeenCalledWith(
      pdf,
      "constancia.pdf",
      "application/pdf",
      "afiliaciones/applications/42/education-documents",
    );
    expect(mocks.extractor.extract).toHaveBeenCalledTimes(1);
    expect(mocks.repository.completeAnalysis).toHaveBeenCalledWith(
      "row-1",
      expect.objectContaining({ result: "PREVALIDATED", cacheHit: false }),
    );
  });

  it("reevalúa la carta UNI reciente sin periodo explícito como válida", async () => {
    const mocks = createMocks();
    mocks.repository.findApplicationContext.mockResolvedValue({
      ...context,
      applicant: {
        fullName: "ESTUDIANTE PRUEBA UNO",
        universityName: "Universidad Nacional de Ingeniería",
        careerName: "Ingeniería Metalurgia",
        declaredCycle: 7,
      },
    });
    mocks.extractor.extract = vi.fn().mockResolvedValue(
      extractionResult({
        tipo_documento: "constancia_estudios",
        condicion_estudiantil_actual: true,
        nombre_completo: "ESTUDIANTE PRUEBA UNO",
        universidad: "UNIVERSIDAD NACIONAL DE INGENIERIA",
        carrera: "INGENIERIA METALURGIA",
        ciclo_academico: "VII",
        periodo_academico: null,
        fecha_emision: "24/11/2026",
        autoridad_emisora: "DECANO DE LA FACULTAD DE INGENIERIA METALURGICA",
        firma_visible: true,
        documento_completo: true,
        legibilidad: "legible",
        advertencias: [],
      }),
    );
    const service = new DocumentPrevalidationService(config, {
      repository: mocks.repository,
      storage: mocks.storage,
      extractor: mocks.extractor,
      now: () => new Date("2026-12-21T12:00:00.000Z"),
    });

    const result = await service.execute(input());

    expect(result.status).toBe("PREVALIDATED");
    expect(result.extraction?.periodoAcademico).toBeNull();
    expect(result.extraction?.condicionEstudiantilActual).toBe(true);
    expect(result.rules.find((item) => item.code === "R06")?.status).toBe("PASS");
  });

  it("un documento que requiere revision manual informa que puede continuar", async () => {
    const mocks = createMocks();
    mocks.extractor.extract = vi.fn().mockResolvedValue(
      extractionResult({
        condicion_estudiantil_actual: null,
        periodo_academico: null,
        fecha_emision: "10/11/2026",
      }),
    );

    const result = await serviceFor(mocks).execute(input());

    expect(result.status).toBe("NEEDS_REVIEW");
    expect(result.message).toContain("Puedes continuar");
    expect(result.rules.find((item) => item.code === "R06")?.status).toBe("UNKNOWN");
  });

  it("TEST-23: reutiliza la extracción y vuelve a aplicar reglas con el nuevo contexto", async () => {
    const mocks = createMocks();
    mocks.repository.findReusableExtraction
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ extraction, fileUrl: "https://s3.example/cached.pdf" });

    const first = await serviceFor(mocks).execute(input());
    const second = await serviceFor(mocks, { currentAcademicPeriod: "2024-II" }).execute(input());

    expect(first.status).toBe("PREVALIDATED");
    expect(second.status).toBe("NEEDS_REVIEW");
    expect(second.cacheHit).toBe(true);
    expect(second.file.url).toBe("https://s3.example/cached.pdf");
    expect(mocks.extractor.extract).toHaveBeenCalledTimes(1);
    expect(mocks.storage.uploadFile).toHaveBeenCalledTimes(1);
    expect(second.rules.find((item) => item.code === "R06")?.status).toBe("UNKNOWN");
  });

  it("TEST-17: un timeout de Gemini devuelve TECHNICAL_ERROR sin perder el archivo", async () => {
    const mocks = createMocks();
    mocks.extractor.extract = vi.fn().mockRejectedValue(
      new DocumentExtractionError("TIMEOUT", "timeout", true),
    );

    const result = await serviceFor(mocks).execute(input());

    expect(result.status).toBe("TECHNICAL_ERROR");
    expect(result.file.url).toBe("https://s3.example/constancia.pdf");
    expect(mocks.repository.markTechnicalError).toHaveBeenCalledWith("row-1", "TIMEOUT", expect.any(Number));
  });

  it("TEST-18/19: JSON inválido o cuota agotada se registran como error técnico", async () => {
    for (const code of ["INVALID_JSON", "QUOTA"] as const) {
      const mocks = createMocks();
      mocks.extractor.extract = vi.fn().mockRejectedValue(
        new DocumentExtractionError(code, "upstream", code === "QUOTA"),
      );
      const result = await serviceFor(mocks).execute(input());
      expect(result.status).toBe("TECHNICAL_ERROR");
      expect(mocks.repository.markTechnicalError).toHaveBeenCalledWith("row-1", code, expect.any(Number));
    }
  });

  it("TEST-20: rechaza un análisis simultáneo del mismo documento", async () => {
    const mocks = createMocks();
    mocks.repository.createProcessingLocked.mockRejectedValue(new PrevalidationInProgressError());

    await expect(serviceFor(mocks).execute(input())).rejects.toMatchObject({
      code: "PREVALIDATION_IN_PROGRESS",
      status: 409,
    });
    expect(mocks.extractor.extract).not.toHaveBeenCalled();
  });

  it("no procesa una solicitud que no es de Asociado Estudiante", async () => {
    const mocks = createMocks();
    mocks.repository.findApplicationContext.mockResolvedValue({ ...context, affiliateType: "ACTIVE" });

    await expect(serviceFor(mocks).execute(input())).rejects.toBeInstanceOf(DocumentPrevalidationServiceError);
    expect(mocks.storage.uploadFile).not.toHaveBeenCalled();
  });

  it("no procesa una solicitud ya enviada", async () => {
    const mocks = createMocks();
    mocks.repository.findApplicationContext.mockResolvedValue({ ...context, status: "PENDING" });

    await expect(serviceFor(mocks).execute(input())).rejects.toMatchObject({
      code: "APPLICATION_NOT_EDITABLE",
      status: 409,
    });
  });

  it("TEST-16: un archivo malformado no se envía a S3 ni a Gemini", async () => {
    const mocks = createMocks();
    await expect(
      serviceFor(mocks).execute({ ...input(), buffer: Buffer.from("%PDF-1.7 roto") }),
    ).rejects.toMatchObject({ code: "MALFORMED" });
    expect(mocks.storage.uploadFile).not.toHaveBeenCalled();
    expect(mocks.extractor.extract).not.toHaveBeenCalled();
  });

  it("un fallo de almacenamiento devuelve STORAGE_ERROR", async () => {
    const mocks = createMocks();
    mocks.storage.uploadFile.mockRejectedValue(new Error("s3 down"));
    await expect(serviceFor(mocks).execute(input())).rejects.toMatchObject({
      code: "STORAGE_ERROR",
      status: 502,
    });
  });

  it("un fallo de persistencia no invalida el resultado calculado", async () => {
    const mocks = createMocks();
    mocks.repository.completeAnalysis.mockRejectedValue(new Error("db down"));
    const result = await serviceFor(mocks).execute(input());
    expect(result.status).toBe("PREVALIDATED");
  });

  it("revalida un documento observado reutilizando el archivo original sin volver a subirlo", async () => {
    const mocks = createMocks();
    const source = storedRow();
    const current = storedRow({
      id: "row-new",
      result: "PREVALIDATED",
      rules: [{ code: "R06", label: "Vigencia académica", status: "PASS", message: "Vigencia acreditada por contexto." }],
      extractionSchemaVersion: "1.1.0",
      promptVersion: "1.1.0",
      rulesVersion: "1.1.0",
      analyzedAt: new Date("2026-12-21T12:00:00.000Z"),
      createdAt: new Date("2026-12-21T12:00:00.000Z"),
    });
    mocks.repository.findApplicationContext.mockResolvedValue({
      ...context,
      applicant: {
        fullName: "ESTUDIANTE PRUEBA UNO",
        universityName: "Universidad Nacional de Ingeniería",
        careerName: "Ingeniería Metalurgia",
        declaredCycle: 7,
      },
    });
    mocks.repository.findStoredDocument
      .mockResolvedValueOnce(source)
      .mockResolvedValueOnce(current);
    mocks.repository.findCurrentVersionAnalysis.mockResolvedValue(null);
    mocks.repository.createProcessingLocked.mockResolvedValue("row-new");
    mocks.extractor.extract = vi.fn().mockResolvedValue(
      extractionResult({
        nombre_completo: "ESTUDIANTE PRUEBA UNO",
        universidad: "UNIVERSIDAD NACIONAL DE INGENIERIA",
        carrera: "INGENIERIA METALURGIA",
        ciclo_academico: "VII",
        periodo_academico: null,
        fecha_emision: "24/11/2026",
        autoridad_emisora: "DECANO DE LA FACULTAD DE INGENIERIA METALURGICA",
        condicion_estudiantil_actual: true,
      }),
    );
    const service = new DocumentPrevalidationService(config, {
      repository: mocks.repository,
      storage: mocks.storage,
      extractor: mocks.extractor,
      now: () => new Date("2026-12-21T12:00:00.000Z"),
    });

    const result = await service.revalidateStored({
      applicationId: 42,
      prevalidationId: "row-old",
      actorUserId: 9,
      trigger: "ADMIN_UI",
    });

    expect(result.previous.result).toBe("OBSERVED");
    expect(result.current.result).toBe("PREVALIDATED");
    expect(result.resultChanged).toBe(true);
    expect(result.reused).toBe(false);
    expect(result.executedByUserId).toBe(9);
    expect(result.changedRules).toEqual([
      expect.objectContaining({ code: "R06", previousStatus: "FAIL", currentStatus: "PASS" }),
    ]);
    expect(mocks.storage.getObjectBuffer).toHaveBeenCalledWith(
      source.fileUrl,
      ["afiliaciones/applications/42"],
    );
    expect(mocks.storage.uploadFile).not.toHaveBeenCalled();
    expect(mocks.extractor.extract).toHaveBeenCalledTimes(1);
    expect(mocks.repository.completeAnalysis).toHaveBeenCalledWith(
      "row-new",
      expect.objectContaining({
        result: "PREVALIDATED",
        revalidationAudit: expect.objectContaining({
          actorUserId: 9,
          trigger: "ADMIN_UI",
          changedRules: [expect.objectContaining({ code: "R06" })],
        }),
      }),
    );
  });

  it("reutiliza un análisis vigente ya existente sin llamar a IA ni crear otra fila", async () => {
    const mocks = createMocks();
    const source = storedRow();
    const current = storedRow({
      id: "row-current",
      result: "PREVALIDATED",
      rules: [{ code: "R06", label: "Vigencia académica", status: "PASS", message: "Vigencia acreditada." }],
      extractionSchemaVersion: "1.1.0",
      promptVersion: "1.1.0",
      rulesVersion: "1.1.0",
      createdAt: new Date("2026-12-01T12:00:00.000Z"),
    });
    mocks.repository.findStoredDocument.mockResolvedValueOnce(source);
    mocks.repository.findCurrentVersionAnalysis.mockResolvedValue(current);

    const result = await serviceFor(mocks).revalidateStored({
      applicationId: 42,
      prevalidationId: "row-old",
      actorUserId: 9,
    });

    expect(result.reused).toBe(true);
    expect(result.current.id).toBe("row-current");
    expect(result.resultChanged).toBe(true);
    expect(result.changedRules[0]).toMatchObject({ code: "R06", previousStatus: "FAIL", currentStatus: "PASS" });
    expect(mocks.storage.getObjectBuffer).not.toHaveBeenCalled();
    expect(mocks.extractor.extract).not.toHaveBeenCalled();
    expect(mocks.repository.completeAnalysis).not.toHaveBeenCalled();
  });

  it("no revalida si el archivo original ya no está disponible", async () => {
    const mocks = createMocks();
    mocks.repository.findStoredDocument.mockResolvedValue(storedRow());
    mocks.repository.findCurrentVersionAnalysis.mockResolvedValue(null);
    mocks.storage.getObjectBuffer.mockRejectedValue(new Error("NoSuchKey"));

    await expect(serviceFor(mocks).revalidateStored({
      applicationId: 42,
      prevalidationId: "row-old",
      actorUserId: 9,
    })).rejects.toMatchObject({ code: "SOURCE_FILE_NOT_AVAILABLE", status: 409 });
    expect(mocks.extractor.extract).not.toHaveBeenCalled();
  });

  it("no revalida si el archivo almacenado no coincide con el hash analizado originalmente", async () => {
    const mocks = createMocks();
    mocks.repository.findStoredDocument.mockResolvedValue(storedRow({ fileHash: "b".repeat(64) }));
    mocks.repository.findCurrentVersionAnalysis.mockResolvedValue(null);

    await expect(serviceFor(mocks).revalidateStored({
      applicationId: 42,
      prevalidationId: "row-old",
      actorUserId: 9,
    })).rejects.toMatchObject({ code: "INVALID_REVALIDATION", status: 409 });
    expect(mocks.extractor.extract).not.toHaveBeenCalled();
  });

  it("no revalida documentos de afiliaciones finalizadas", async () => {
    const mocks = createMocks();
    mocks.repository.findApplicationContext.mockResolvedValue({ ...context, status: "COMPLETED" });

    await expect(serviceFor(mocks).revalidateStored({
      applicationId: 42,
      prevalidationId: "row-old",
      actorUserId: 9,
    })).rejects.toMatchObject({ code: "APPLICATION_FINALIZED", status: 409 });
    expect(mocks.repository.findStoredDocument).not.toHaveBeenCalled();
    expect(mocks.storage.getObjectBuffer).not.toHaveBeenCalled();
  });

  it("detecta candidatos antiguos observados por R06 sin llamar a IA", async () => {
    const mocks = createMocks();
    const baseCandidate: Omit<RecoveryCandidateRecord, "id" | "rules" | "extraction"> = {
      applicationId: 42,
      fileName: "constancia.pdf",
      result: "OBSERVED",
      promptVersion: "1.0.0",
      extractionSchemaVersion: "1.0.0",
      rulesVersion: "1.0.0",
      analyzedAt: new Date("2026-11-16T12:00:00.000Z"),
      createdAt: new Date("2026-11-16T12:00:00.000Z"),
    };
    mocks.repository.findRecoveryCandidates.mockResolvedValue([
      {
        ...baseCandidate,
        id: "legacy-r06",
        extraction: { ...extraction, periodo_academico: null },
        rules: [{ code: "R06", label: "Vigencia académica", status: "FAIL", message: "No se identifica el periodo académico que acredite vigencia." }],
      },
      {
        ...baseCandidate,
        id: "legacy-r01",
        extraction,
        rules: [{ code: "R01", label: "Tipo de documento", status: "FAIL", message: "Ficha de matrícula." }],
      },
    ]);

    const candidates = await serviceFor(mocks).listRecoveryCandidates(10);

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ prevalidationId: "legacy-r06", applicationId: 42 });
    expect(mocks.extractor.extract).not.toHaveBeenCalled();
  });
});
