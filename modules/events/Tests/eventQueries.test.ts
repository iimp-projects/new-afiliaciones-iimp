import { describe, expect, it } from "vitest";
import type { QuotaHistoryRow } from "@/modules/afiliaciones/quotas/Models/QuotaAdmin";
import {
  buildInscriptionExportParams,
  buildInscriptionHistoryParams,
  buildSieHistoryParams,
  displayHistoryAmount,
  inscriptionSyncLabel,
  inscriptionSyncTone,
} from "../Utils/eventQueries";

const historyRow = (overrides: Partial<QuotaHistoryRow> = {}): QuotaHistoryRow => ({
  id: 1,
  personId: 10,
  institutionalCode: "000123",
  personName: "Ana Pérez",
  documentType: "DNI",
  documentNumber: "12345678",
  categoryCode: "ACTIVO",
  categoryName: "Activo",
  concept: "INSCRIPCION",
  quotaNumber: null,
  year: 2024,
  currency: "S/",
  amount: "150.00",
  accountingStatus: "PENDIENTE",
  paidAt: null,
  periodStart: "2024-01-01",
  periodEnd: "2024-12-31",
  receiptSerie: null,
  receiptNumber: null,
  provider: "SIE",
  lastSeenAt: new Date("2024-06-01T10:00:00Z"),
  isPresentInLastSuccessfulSync: true,
  ...overrides,
});

describe("eventQueries", () => {
  it("builds the real inscription history query with concept INSCRIPCION", () => {
    const params = buildInscriptionHistoryParams({ search: "ana", year: "2024", accountingStatus: "PENDIENTE", financialStatus: "", currency: "S/", category: "ACTIVO" }, 2, 20);
    expect(params.get("concept")).toBe("INSCRIPCION");
    expect(params.get("paidOnly")).toBe("true");
    expect(params.get("search")).toBe("ana");
    expect(params.get("year")).toBe("2024");
    expect(params.get("accountingStatus")).toBe("PENDIENTE");
    expect(params.get("currency")).toBe("S/");
    expect(params.get("page")).toBe("2");
    expect(params.get("pageSize")).toBe("20");
    expect(params.has("financialStatus")).toBe(false);
  });

  it("includes absent records only when requested in the SIE view", () => {
    expect(buildSieHistoryParams({}, 1, 10).has("includeAbsent")).toBe(false);
    expect(buildSieHistoryParams({}, 1, 10).has("paidOnly")).toBe(false);
    expect(buildSieHistoryParams({ includeAbsent: "true" }, 1, 10).get("includeAbsent")).toBe("true");
  });

  it("builds the history export query with the real export type", () => {
    const params = buildInscriptionExportParams({ year: "2024" });
    expect(params.get("type")).toBe("history");
    expect(params.get("concept")).toBe("INSCRIPCION");
    expect(params.get("paidOnly")).toBe("true");
    expect(params.get("year")).toBe("2024");
  });

  it("uses the real currency of each record", () => {
    expect(displayHistoryAmount(historyRow())).toBe("S/ 150.00");
    expect(displayHistoryAmount(historyRow({ currency: "US$", currencyNormalized: "USD", amount: "80.00" }))).toBe("US$ 80.00");
    expect(displayHistoryAmount(historyRow({ paymentTotalAmount: "300.00" }))).toBe("S/ 300.00");
  });

  it("derives the institutional sync state from the real last sync presence", () => {
    expect(inscriptionSyncLabel(historyRow())).toBe("Sincronizada");
    expect(inscriptionSyncLabel(historyRow({ isPresentInLastSuccessfulSync: false }))).toBe("Pendiente de verificación");
    expect(inscriptionSyncLabel(historyRow({ financialStatus: "DESCONOCIDA" }))).toBe("Con incidencia");
    expect(inscriptionSyncTone(historyRow())).toContain("emerald");
    expect(inscriptionSyncTone(historyRow({ isPresentInLastSuccessfulSync: false }))).toContain("amber");
  });
});
