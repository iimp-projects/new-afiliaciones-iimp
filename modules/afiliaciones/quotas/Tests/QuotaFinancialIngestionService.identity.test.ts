import { describe, expect, it, vi } from "vitest";
import type { SieFinancialQuotaState } from "@/modules/afiliaciones/associates-integration/Models/AssociateIntegration";
import type { IFinancialQuotaRepository } from "../Repositories/Interfaces/IQuotaRepository";
import { QuotaFinancialIngestionService } from "../Services/QuotaFinancialIngestionService";

function state(socCod: string): SieFinancialQuotaState {
  return {
    status: true,
    orgCod: "001",
    socCod,
    estadoAsociado: "X",
    codigoPersona: "P1",
    sistemaOrigen: "SIE",
    versionContrato: "v2",
    fechaConsulta: "2026-12-03T00:00:00Z",
    cuotas: [],
  };
}

function repository() {
  const repo = {
    listFinancialByCode: vi.fn(async () => []),
    applyFinancialPlan: vi.fn(async () => ({ enriched: 0, inserted: 0, unchanged: 0 })),
  };
  return { repo: repo as unknown as IFinancialQuotaRepository & typeof repo };
}

const candidate = { code: "00034", personId: 1, documentType: "DNI" as const, documentNumber: "12345678" };

describe("QuotaFinancialIngestionService - identidad v2", () => {
  it("rechaza una respuesta v2 de otro SocCod sin escribir", async () => {
    const { repo } = repository();
    const service = new QuotaFinancialIngestionService(repo);
    await expect(service.plan(candidate, state("04116"))).rejects.toMatchObject({ code: "IDENTITY_CONFLICT" });
    expect(repo.listFinancialByCode).not.toHaveBeenCalled();
    expect(repo.applyFinancialPlan).not.toHaveBeenCalled();
  });

  it("acepta la respuesta del mismo SocCod", async () => {
    const { repo } = repository();
    const service = new QuotaFinancialIngestionService(repo);
    const planned = await service.plan(candidate, state("00034"));
    expect(planned.normalized).toHaveLength(0);
    expect(repo.listFinancialByCode).toHaveBeenCalledWith("00034");
  });
});
