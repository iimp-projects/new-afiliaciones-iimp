import { describe, expect, it } from "vitest";
import {
  assertQuotaFinancialUpdatesAllowed,
  assertSieQuotaReadsAllowed,
  getQuotaCreationSource,
  getQuotaReadSource,
  isLocalQuotaCreationSource,
  isPostgresQuotaSource,
  isQuotaFinancialUpdateEnabled,
  isSieFallbackEnabled,
  QuotaSourceConfigurationError,
  shouldQuerySieForQuotaReads,
} from "../Config/QuotaSourceConfig";

describe("QuotaSourceConfig", () => {
  it("conserva SIE como fuente por defecto (sin cambio operativo)", () => {
    expect(getQuotaReadSource({})).toBe("SIE");
    expect(getQuotaCreationSource({})).toBe("SIE");
    expect(isPostgresQuotaSource({})).toBe(false);
    expect(isLocalQuotaCreationSource({})).toBe(false);
    expect(shouldQuerySieForQuotaReads({})).toBe(true);
    expect(isSieFallbackEnabled({})).toBe(true);
  });

  it("selecciona PostgreSQL para lectura y creacion", () => {
    const env = { QUOTA_READ_SOURCE: "postgres", QUOTA_CREATE_SOURCE: "POSTGRESQL" };
    expect(getQuotaReadSource(env)).toBe("POSTGRES");
    expect(isPostgresQuotaSource(env)).toBe(true);
    expect(getQuotaCreationSource(env)).toBe("POSTGRES");
    expect(isLocalQuotaCreationSource(env)).toBe(true);
    expect(shouldQuerySieForQuotaReads(env)).toBe(false);
  });

  it("nunca permite fallback a SIE cuando la fuente es PostgreSQL", () => {
    expect(isSieFallbackEnabled({ QUOTA_READ_SOURCE: "POSTGRES", QUOTA_SIE_FALLBACK_ENABLED: "true" })).toBe(false);
    expect(isSieFallbackEnabled({ QUOTA_READ_SOURCE: "SIE", QUOTA_SIE_FALLBACK_ENABLED: "false" })).toBe(false);
    expect(isSieFallbackEnabled({ QUOTA_READ_SOURCE: "SIE", QUOTA_SIE_FALLBACK_ENABLED: "true" })).toBe(true);
  });

  it("deshabilitadas por defecto las actualizaciones financieras", () => {
    expect(isQuotaFinancialUpdateEnabled({})).toBe(false);
    expect(isQuotaFinancialUpdateEnabled({ QUOTA_FINANCIAL_UPDATE_ENABLED: "true" })).toBe(true);
  });

  it("ante un valor invalido conserva el comportamiento vigente (SIE)", () => {
    expect(getQuotaReadSource({ QUOTA_READ_SOURCE: "oracle" })).toBe("SIE");
    expect(getQuotaCreationSource({ QUOTA_CREATE_SOURCE: "??" })).toBe("SIE");
  });

  it("exige aprobacion explicita para activar PostgreSQL en produccion", () => {
    expect(getQuotaReadSource({ NODE_ENV: "production", QUOTA_READ_SOURCE: "POSTGRES" })).toBe("SIE");
    expect(getQuotaCreationSource({ NODE_ENV: "production", QUOTA_CREATE_SOURCE: "POSTGRES" })).toBe("SIE");
    expect(getQuotaReadSource({ NODE_ENV: "production", QUOTA_READ_SOURCE: "POSTGRES", QUOTA_CUTOVER_APPROVED: "true" })).toBe("POSTGRES");
    expect(getQuotaCreationSource({ NODE_ENV: "production", QUOTA_CREATE_SOURCE: "POSTGRES", QUOTA_CUTOVER_APPROVED: "true" })).toBe("POSTGRES");
  });

  it("bloquea consultas a SIE cuando la fuente es PostgreSQL", () => {
    expect(() => assertSieQuotaReadsAllowed({ QUOTA_READ_SOURCE: "POSTGRES" })).toThrow(QuotaSourceConfigurationError);
    expect(() => assertSieQuotaReadsAllowed({ QUOTA_READ_SOURCE: "SIE" })).not.toThrow();
  });

  it("bloquea actualizaciones financieras salvo habilitacion explicita", () => {
    expect(() => assertQuotaFinancialUpdatesAllowed({})).toThrow(QuotaSourceConfigurationError);
    expect(() => assertQuotaFinancialUpdatesAllowed({ QUOTA_FINANCIAL_UPDATE_ENABLED: "true" })).not.toThrow();
  });
});
