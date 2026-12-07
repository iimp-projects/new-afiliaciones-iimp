import { describe, expect, it } from "vitest";
import type { SieAssociateListPage } from "@/modules/afiliaciones/associates-integration/Models/SieAssociateList";
import type { IQuotaUniverseRepository, UniversePerson, UniverseSieRecord } from "../Repositories/Interfaces/IQuotaUniverseRepository";
import { QuotaCodeUniverseService } from "../Services/QuotaCodeUniverseService";

class FakeUniverseRepository implements IQuotaUniverseRepository {
  sieRecords: UniverseSieRecord[] = [];
  async listSieRecords(): Promise<UniverseSieRecord[]> {
    return this.sieRecords;
  }
  async listCompletedApplicationPersons(): Promise<UniversePerson[]> {
    return [];
  }
  async findPersonsByIds(): Promise<UniversePerson[]> {
    return [];
  }
}

function record(overrides: Partial<UniverseSieRecord> = {}): UniverseSieRecord {
  return {
    personId: 1,
    externalCode: "00034",
    sourceDocumentType: "1",
    documentNumber: "00123456",
    sourceType: "A",
    linkStatus: "LINKED",
    ...overrides,
  };
}

type ListInput = { pagina?: number; tamanioPagina?: number; tipo?: string };

function apiPage(page: number, totalPages: number, codes: Array<{ code: string; docType?: string; docNumber?: string; type?: string }>): SieAssociateListPage {
  return {
    pagina: page,
    tamanioPagina: 500,
    totalRegistros: totalPages * 500,
    totalPaginas: totalPages,
    associates: codes.map((item) => ({
      documentType: item.docType ?? "1",
      documentNumber: item.docNumber ?? "00123456",
      externalCode: item.code,
      sourceType: item.type ?? "A",
      sourceDescription: "Activo",
      passwordPresent: false,
    })),
  };
}

describe("QuotaCodeUniverseService", () => {
  it("1. persona con un único SocCod queda LINKED", async () => {
    const repo = new FakeUniverseRepository();
    repo.sieRecords = [record()];
    const selection = await new QuotaCodeUniverseService(repo).resolveFromRecords();
    expect(selection.candidates).toHaveLength(1);
    expect(selection.candidates[0]).toMatchObject({ code: "00034", personId: 1, status: "LINKED", documentType: "DNI" });
  });

  it("2. persona con múltiples códigos históricos enumera todos (no colapsa por documento)", async () => {
    const repo = new FakeUniverseRepository();
    repo.sieRecords = [
      record({ externalCode: "00034" }),
      record({ externalCode: "04116" }),
      record({ externalCode: "12473" }),
    ];
    const selection = await new QuotaCodeUniverseService(repo).resolveFromRecords();
    expect(selection.candidates.map((candidate) => candidate.code)).toEqual(["00034", "04116", "12473"]);
    expect(selection.report.linked).toBe(3);
  });

  it("3. un asociado sin cuotas locales igual aparece en el universo por código", async () => {
    const repo = new FakeUniverseRepository();
    repo.sieRecords = [record({ externalCode: "99999", personId: 42 })];
    const selection = await new QuotaCodeUniverseService(repo).resolveFromRecords();
    expect(selection.candidates[0]).toMatchObject({ code: "99999", personId: 42, status: "LINKED" });
  });

  it("4. preserva ceros a la izquierda y no convierte a entero", async () => {
    const repo = new FakeUniverseRepository();
    repo.sieRecords = [record({ externalCode: "00034" })];
    const selection = await new QuotaCodeUniverseService(repo).resolveFromRecords();
    expect(selection.candidates[0].code).toBe("00034");
    expect(typeof selection.candidates[0].code).toBe("string");
  });

  it("11. código sin vinculación se clasifica UNLINKED", async () => {
    const repo = new FakeUniverseRepository();
    repo.sieRecords = [record({ personId: null, linkStatus: "UNLINKED" })];
    const selection = await new QuotaCodeUniverseService(repo).resolveFromRecords();
    expect(selection.candidates[0].status).toBe("UNLINKED");
    expect(selection.report.unlinked).toBe(1);
  });

  it("12. identidad ambigua (CONFLICT) se clasifica AMBIGUOUS_IDENTITY", async () => {
    const repo = new FakeUniverseRepository();
    repo.sieRecords = [record({ linkStatus: "CONFLICT" })];
    const selection = await new QuotaCodeUniverseService(repo).resolveFromRecords();
    expect(selection.candidates[0].status).toBe("AMBIGUOUS_IDENTITY");
    expect(selection.report.ambiguous).toBe(1);
  });

  it("13. API con historial vacío devuelve universo vacío sin error", async () => {
    const repo = new FakeUniverseRepository();
    const client = { listAssociates: async (_input: ListInput): Promise<SieAssociateListPage> => apiPage(1, 0, []) };
    const selection = await new QuotaCodeUniverseService(repo).resolveFromApi(client);
    expect(selection.report.totalCodes).toBe(0);
  });

  it("14. error/timeout de la API se propaga sin inventar códigos", async () => {
    const repo = new FakeUniverseRepository();
    const client = { listAssociates: async (_input: ListInput): Promise<SieAssociateListPage> => { throw new Error("SIE_TIMEOUT"); } };
    await expect(new QuotaCodeUniverseService(repo).resolveFromApi(client)).rejects.toThrow("SIE_TIMEOUT");
  });

  it("19. respeta la paginación declarada y deduplica códigos repetidos", async () => {
    const repo = new FakeUniverseRepository();
    repo.sieRecords = [record({ externalCode: "000001" }), record({ externalCode: "000002" })];
    const pages: Record<number, SieAssociateListPage> = {
      1: apiPage(1, 2, [{ code: "000001" }, { code: "000002" }]),
      2: apiPage(2, 2, [{ code: "000001" }, { code: "000003" }]),
    };
    const client = { listAssociates: async ({ pagina }: ListInput): Promise<SieAssociateListPage> => pages[pagina ?? 1] ?? apiPage(pagina ?? 1, 2, []) };
    const selection = await new QuotaCodeUniverseService(repo).resolveFromApi(client);
    expect(selection.report.pages).toBe(2);
    expect(selection.candidates.map((candidate) => candidate.code)).toEqual(["000001", "000002", "000003"]);
    expect(selection.report.duplicates).toBe(1);
    expect(selection.candidates.find((candidate) => candidate.code === "000003")?.status).toBe("MISSING_RECORD");
  });

  it("19b. aborta si la API declara más páginas que el máximo de seguridad", async () => {
    const repo = new FakeUniverseRepository();
    const client = { listAssociates: async (_input: ListInput): Promise<SieAssociateListPage> => apiPage(1, 150, [{ code: "000001" }]) };
    await expect(new QuotaCodeUniverseService(repo).resolveFromApi(client, { maxPages: 100 })).rejects.toThrow("CODE_UNIVERSE_TOO_MANY_PAGES");
  });

  it("20. sin conectividad a SQL Server, el fallback por registros sigue funcionando", async () => {
    const repo = new FakeUniverseRepository();
    repo.sieRecords = [record()];
    const selection = await new QuotaCodeUniverseService(repo).resolveFromRecords();
    expect(selection.report.source).toBe("RECORDS");
    expect(selection.report.totalCodes).toBe(1);
  });

  it("identifica códigos especiales y documentos inválidos", async () => {
    const repo = new FakeUniverseRepository();
    repo.sieRecords = [
      record({ externalCode: "SOC-ESPECIAL" }),
      record({ externalCode: "00077", sourceDocumentType: "RUC", documentNumber: "20000000001" }),
    ];
    const selection = await new QuotaCodeUniverseService(repo).resolveFromRecords();
    const special = selection.candidates.find((candidate) => candidate.code === "SOC-ESPECIAL");
    const invalid = selection.candidates.find((candidate) => candidate.code === "00077");
    expect(special?.status).toBe("SPECIAL_CODE");
    expect(invalid?.status).toBe("INVALID_DOCUMENT");
  });
});
