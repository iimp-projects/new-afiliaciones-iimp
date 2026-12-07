import { describe, expect, it } from "vitest";
import { AssociatesApiError } from "@/modules/afiliaciones/associates-integration/Clients/AssociatesApiError";
import type { SieFinancialQuotaState } from "@/modules/afiliaciones/associates-integration/Models/AssociateIntegration";
import { QuotaSieClient } from "../Services/QuotaSieClient";

const state: SieFinancialQuotaState = {
  status: true,
  orgCod: "001",
  socCod: "00205",
  estadoAsociado: "V",
  codigoPersona: "P1",
  sistemaOrigen: "SIE",
  versionContrato: "v2",
  fechaConsulta: "2026-12-03T00:00:00Z",
  cuotas: [],
};

describe("QuotaSieClient - contrato financiero v2", () => {
  it("devuelve STATE en una consulta v2 exitosa", async () => {
    const client = new QuotaSieClient({
      getAssociateState: async () => ({ status: false, message: "no usado" }),
      getFinancialQuotaStateBySocCod: async () => state,
    });
    const result = await client.queryFinancialBySocCod("00205");
    expect(result.kind).toBe("STATE");
    if (result.kind === "STATE" && result.state.status === true) expect(result.state.socCod).toBe("00205");
  });

  it("clasifica timeout de SIE sin reintentar indefinidamente", async () => {
    const client = new QuotaSieClient({
      getAssociateState: async () => ({ status: false, message: "no usado" }),
      getFinancialQuotaStateBySocCod: async () => {
        throw new AssociatesApiError("timeout", { retryable: true, operation: "GET_FINANCIAL_QUOTA_STATE", kind: "TIMEOUT" });
      },
    }, { maxAttempts: 1, sleep: async () => {}, clock: () => 0 });
    const result = await client.queryFinancialBySocCod("00205");
    expect(result.kind).toBe("FAILED");
    if (result.kind === "FAILED") expect(result.error.code).toBe("SIE_TIMEOUT");
  });

  it("devuelve NOT_FOUND si SIE no conoce el SocCod", async () => {
    const client = new QuotaSieClient({
      getAssociateState: async () => ({ status: false, message: "no usado" }),
      getFinancialQuotaStateBySocCod: async () => ({ status: false, message: "No es asociado" }),
    });
    const result = await client.queryFinancialBySocCod("99999");
    expect(result.kind).toBe("NOT_FOUND");
  });
});
