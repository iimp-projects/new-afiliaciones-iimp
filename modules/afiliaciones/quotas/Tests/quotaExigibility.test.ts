import { describe, expect, it } from "vitest";
import {
  isQuotaDebtExigible,
  isQuotaFinanciallyInconsistent,
  readSaldoConsistente,
} from "@/modules/afiliaciones/quotas/Services/quotaExigibility";

describe("quotaExigibility", () => {
  it("lee saldoConsistente del JSON de calidad", () => {
    expect(readSaldoConsistente({ saldoConsistente: false })).toBe(false);
    expect(readSaldoConsistente({ saldoConsistente: true })).toBe(true);
    expect(readSaldoConsistente(null)).toBeNull();
    expect(readSaldoConsistente({})).toBeNull();
  });

  it("marca inconsistente cuando financialStatus es DESCONOCIDA", () => {
    expect(isQuotaFinanciallyInconsistent({ financialStatus: "DESCONOCIDA" })).toBe(true);
    expect(isQuotaFinanciallyInconsistent({ financialStatus: "PENDIENTE" })).toBe(false);
  });

  it("marca inconsistente cuando saldoConsistente=false", () => {
    expect(isQuotaFinanciallyInconsistent({ financialDataQuality: { saldoConsistente: false } })).toBe(true);
    expect(isQuotaFinanciallyInconsistent({ financialDataQuality: { saldoConsistente: true } })).toBe(false);
  });

  it("una cuota PENDIENTE legitima sigue siendo exigible", () => {
    expect(isQuotaDebtExigible({ concept: "CUOTA", accountingStatus: "PENDIENTE", financialStatus: "PENDIENTE" })).toBe(true);
    expect(isQuotaDebtExigible({ concept: "CUOTA", accountingStatus: "PENDIENTE" })).toBe(true);
  });

  it("DESCONOCIDA o saldo inconsistente no es exigible (aunque PENDIENTE)", () => {
    expect(isQuotaDebtExigible({ concept: "CUOTA", accountingStatus: "PENDIENTE", financialStatus: "DESCONOCIDA" })).toBe(false);
    expect(isQuotaDebtExigible({ concept: "CUOTA", accountingStatus: "PENDIENTE", financialDataQuality: { saldoConsistente: false } })).toBe(false);
  });

  it("no es exigible si no es CUOTA o no esta PENDIENTE", () => {
    expect(isQuotaDebtExigible({ concept: "INSCRIPCION", accountingStatus: "PENDIENTE" })).toBe(false);
    expect(isQuotaDebtExigible({ concept: "CUOTA", accountingStatus: "FACTURADO" })).toBe(false);
  });
});
