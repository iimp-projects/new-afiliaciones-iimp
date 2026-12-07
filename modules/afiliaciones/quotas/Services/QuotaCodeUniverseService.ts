import type { DocumentType } from "@prisma/client";
import type {
  QuotaAssociateListSource,
  QuotaCodeCandidate,
  QuotaCodeSelection,
  QuotaCodeStatus,
  QuotaCodeUniverseReport,
} from "../Models/QuotaCodeUniverse";
import type { IQuotaUniverseRepository, UniverseSieRecord } from "../Repositories/Interfaces/IQuotaUniverseRepository";

type UniverseDependency = Pick<IQuotaUniverseRepository, "listSieRecords">;

type ApiDocument = { documentType: string; documentNumber: string; sourceType: string };

const DOCUMENT_TYPE_BY_VALUE: Readonly<Record<string, DocumentType>> = {
  "1": "DNI",
  "4": "CE",
  "7": "PASSPORT",
  DNI: "DNI",
  CE: "CE",
  PASSPORT: "PASSPORT",
};

/** Código institucional esperado: dígitos, hasta 10 posiciones (char(10) con ceros). */
const CODE_PATTERN = /^\d{1,10}$/;

export type QuotaCodeUniverseOptions = {
  pageSize?: number;
  maxPages?: number;
  gapMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

/**
 * Enumera el padrón institucional por **código** (no por documento).
 *
 * A diferencia de `QuotaUniverseService`, no colapsa múltiples `SocCod` de una
 * misma persona: cada código genera un candidato propio. Los códigos se tratan
 * siempre como cadena para preservar ceros a la izquierda.
 */
export class QuotaCodeUniverseService {
  constructor(private readonly repository: UniverseDependency) {}

  /** Universo completo desde los registros de vinculación locales (fallback sin API). */
  async resolveFromRecords(): Promise<QuotaCodeSelection> {
    const records = await this.repository.listSieRecords();
    const recordMap = buildRecordMap(records);
    const codes = [...recordMap.keys()];
    return this.build(codes, recordMap, {
      source: "RECORDS",
      pages: 0,
      totalRegistros: codes.length,
      duplicates: 0,
    });
  }

  /** Universo completo desde `POST /ventas/asociados/lista`, resuelto contra los vínculos locales. */
  async resolveFromApi(client: QuotaAssociateListSource, options: QuotaCodeUniverseOptions = {}): Promise<QuotaCodeSelection> {
    const pageSize = clamp(options.pageSize ?? 500, 1, 1000);
    const maxPages = Math.max(1, options.maxPages ?? 100);
    const records = await this.repository.listSieRecords();
    const recordMap = buildRecordMap(records);

    const seen = new Set<string>();
    const apiDocuments = new Map<string, ApiDocument>();
    let duplicates = 0;
    let pages = 0;
    let totalPaginas = 0;
    let totalRegistros = 0;

    for (let page = 1; page <= Math.max(1, totalPaginas); page += 1) {
      if (page > 1 && options.gapMs && options.gapMs > 0 && options.sleep) {
        await options.sleep(options.gapMs);
      }
      const result = await client.listAssociates({ pagina: page, tamanioPagina: pageSize });
      pages = page;
      if (page === 1) {
        const declared = Number.isInteger(result.totalPaginas) && result.totalPaginas > 0 ? result.totalPaginas : 1;
        if (declared > maxPages) {
          throw new Error(`CODE_UNIVERSE_TOO_MANY_PAGES:${declared}`);
        }
        totalPaginas = declared;
        totalRegistros = Number.isInteger(result.totalRegistros) && result.totalRegistros >= 0 ? result.totalRegistros : 0;
      }
      for (const associate of result.associates) {
        const code = typeof associate.externalCode === "string" ? associate.externalCode.trim() : "";
        if (!code) continue;
        if (seen.has(code)) {
          duplicates += 1;
          continue;
        }
        seen.add(code);
        apiDocuments.set(code, {
          documentType: associate.documentType,
          documentNumber: associate.documentNumber,
          sourceType: associate.sourceType,
        });
      }
      if (result.associates.length === 0 && page >= totalPaginas) break;
    }

    const codes = [...seen];
    return this.build(codes, recordMap, {
      source: "API",
      pages,
      totalRegistros: totalRegistros || codes.length,
      duplicates,
    }, apiDocuments);
  }

  private build(
    codes: readonly string[],
    records: ReadonlyMap<string, UniverseSieRecord>,
    meta: { source: "API" | "RECORDS"; pages: number; totalRegistros: number; duplicates: number },
    apiDocuments?: ReadonlyMap<string, ApiDocument>,
  ): QuotaCodeSelection {
    const report: QuotaCodeUniverseReport = {
      source: meta.source,
      totalCodes: codes.length,
      linked: 0,
      unlinked: 0,
      missingRecord: 0,
      specialCode: 0,
      ambiguous: 0,
      invalidDocument: 0,
      pages: meta.pages,
      totalRegistros: meta.totalRegistros,
      duplicates: meta.duplicates,
    };
    const candidates = codes.map((code) => {
      const candidate = classifyCode(code, records.get(code), apiDocuments?.get(code));
      countStatus(report, candidate.status);
      return candidate;
    });
    return { candidates, report };
  }
}

function buildRecordMap(records: readonly UniverseSieRecord[]): Map<string, UniverseSieRecord> {
  const map = new Map<string, UniverseSieRecord>();
  for (const record of records) {
    const code = typeof record.externalCode === "string" ? record.externalCode.trim() : "";
    if (!code) continue;
    // external_code es único; ante duplicados se conserva el primero.
    if (!map.has(code)) map.set(code, record);
  }
  return map;
}

function classifyCode(code: string, record: UniverseSieRecord | undefined, apiDocument?: ApiDocument): QuotaCodeCandidate {
  const documentType = resolveDocumentType(record?.sourceDocumentType, apiDocument?.documentType);
  const documentNumber = nonEmpty(record?.documentNumber) ?? nonEmpty(apiDocument?.documentNumber);
  const sourceType = nonEmpty(record?.sourceType) ?? nonEmpty(apiDocument?.sourceType);

  if (!CODE_PATTERN.test(code)) {
    return candidate(code, record?.personId ?? null, documentType, documentNumber, sourceType, "SPECIAL_CODE", ["NON_NUMERIC_OR_TOO_LONG"]);
  }
  if (!record) {
    return candidate(code, null, documentType, documentNumber, sourceType, "MISSING_RECORD", ["NO_SIE_RECORD"]);
  }
  if (record.linkStatus === "CONFLICT") {
    return candidate(code, record.personId ?? null, documentType, documentNumber, sourceType, "AMBIGUOUS_IDENTITY", ["LINK_CONFLICT"]);
  }
  if (record.personId == null) {
    return candidate(code, null, documentType, documentNumber, sourceType, "UNLINKED", ["NO_PERSON_LINK"]);
  }
  if (!documentType || !documentNumber) {
    return candidate(code, record.personId, documentType, documentNumber, sourceType, "INVALID_DOCUMENT", ["UNSUPPORTED_OR_MISSING_DOCUMENT"]);
  }
  return candidate(code, record.personId, documentType, documentNumber, sourceType, "LINKED", []);
}

function candidate(
  code: string,
  personId: number | null,
  documentType: DocumentType | null,
  documentNumber: string | null,
  sourceType: string | null,
  status: QuotaCodeStatus,
  reasons: string[],
): QuotaCodeCandidate {
  return { code, personId, documentType, documentNumber, sourceType, status, reasons };
}

function countStatus(report: QuotaCodeUniverseReport, status: QuotaCodeStatus): void {
  switch (status) {
    case "LINKED": report.linked += 1; break;
    case "UNLINKED": report.unlinked += 1; break;
    case "MISSING_RECORD": report.missingRecord += 1; break;
    case "SPECIAL_CODE": report.specialCode += 1; break;
    case "AMBIGUOUS_IDENTITY": report.ambiguous += 1; break;
    case "INVALID_DOCUMENT": report.invalidDocument += 1; break;
  }
}

function resolveDocumentType(...values: Array<string | null | undefined>): DocumentType | null {
  for (const value of values) {
    if (typeof value !== "string") continue;
    const mapped = DOCUMENT_TYPE_BY_VALUE[value.trim().toUpperCase()];
    if (mapped) return mapped;
  }
  return null;
}

function nonEmpty(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}
