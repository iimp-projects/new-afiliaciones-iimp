import { describe, expect, it } from "vitest";
import { isAdvanceQuotasEnabled, isAdvanceQuotasGatewayEnabled, isAdvanceQuotasPaymentsEnabled, isAdvanceQuotasSimulationEnabled } from "../Config/QuotaAdvanceConfig";

describe("QuotaAdvanceConfig", () => {
  it("mantiene las nuevas funcionalidades deshabilitadas por defecto", () => {
    expect(isAdvanceQuotasEnabled({})).toBe(false);
    expect(isAdvanceQuotasPaymentsEnabled({ ADVANCE_QUOTAS_ENABLED: "true" })).toBe(false);
    expect(isAdvanceQuotasGatewayEnabled({ ADVANCE_QUOTAS_ENABLED: "true", ADVANCE_QUOTAS_PAYMENTS_ENABLED: "true" })).toBe(false);
    expect(isAdvanceQuotasSimulationEnabled({})).toBe(false);
  });

  it("habilita pasarela solo con pago y flag específico", () => {
    expect(isAdvanceQuotasGatewayEnabled({ ADVANCE_QUOTAS_ENABLED: "true", ADVANCE_QUOTAS_PAYMENTS_ENABLED: "true", ADVANCE_QUOTAS_GATEWAY_ENABLED: "true" })).toBe(true);
  });

  it("nunca permite simulación en producción", () => {
    expect(isAdvanceQuotasSimulationEnabled({ ADVANCE_QUOTAS_SIMULATION_ENABLED: "true", NODE_ENV: "production" })).toBe(false);
    expect(isAdvanceQuotasSimulationEnabled({ ADVANCE_QUOTAS_SIMULATION_ENABLED: "true", NODE_ENV: "development" })).toBe(true);
  });
});
