import { AssociateIntegrationStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";
import type { AssociateRequestPayloadSnapshot } from "../Models/AssociateIntegration";
import { classifyHistoricalSnapshot } from "../Services/AssociateSnapshotHistoricalDiagnostic";

const paidSnapshot = (): AssociateRequestPayloadSnapshot => ({
  Operacion: "PAGO_PASARELA",
  Pago: { NumeroOperacion: "OP-1", TipoPago: 5, Fecha: "2026-01-05" },
  TipoDocumento: "1",
  NumDocumento: "72183002",
  Tipo: "A",
  Nombres: "Ana",
  ApellidoPaterno: "Perez",
  ApellidoMaterno: "Lopez",
  Direccion: "Jr. 1",
  Telefono: "999",
  Email: "a@b.com",
  TipoFacturacion: "03",
  TipDocFacturacion: "1",
  NumDocFacturacion: "72183002",
  ApellidoPaternoFact: "Perez",
  ApellidoMaternoFact: "Lopez",
  NombresFact: "Ana",
  DirFacturacion: "Jr. 1",
  servicios: [{ concepto: "CUOTA", anno: 2026, moneda: "S/", monto: 150, cortesia: false }],
});

describe("classifyHistoricalSnapshot", () => {
  it("nunca reenvía operaciones ya sincronizadas", () => {
    const result = classifyHistoricalSnapshot({ status: AssociateIntegrationStatus.SYNCED, attempts: 1, attemptHistoryCount: 1, requestPayloadSnapshot: paidSnapshot() });
    expect(result.category).toBe("SYNCED_ALREADY");
    expect(result.requiresReconciliation).toBe(false);
  });

  it("marca las gratuitas (total 0) sin Operacion como FREE", () => {
    const snapshot = { ...paidSnapshot(), Operacion: undefined, Pago: undefined, servicios: [{ concepto: "CUOTA", anno: 2026, moneda: "S/", monto: 0, cortesia: true }] } as AssociateRequestPayloadSnapshot;
    const result = classifyHistoricalSnapshot({ status: AssociateIntegrationStatus.FAILED, attempts: 0, attemptHistoryCount: 0, requestPayloadSnapshot: snapshot });
    expect(result.category).toBe("FREE");
    expect(result.canPrepareWithContract).toBe(true);
  });

  it("identifica operaciones nunca enviadas con contrato completo", () => {
    const result = classifyHistoricalSnapshot({ status: AssociateIntegrationStatus.PENDING, attempts: 0, attemptHistoryCount: 0, requestPayloadSnapshot: paidSnapshot() });
    expect(result.category).toBe("NEVER_SENT");
    expect(result.canPrepareWithContract).toBe(true);
  });

  it("bloquea la recomposición automática cuando falta Operacion/Pago", () => {
    const snapshot = { ...paidSnapshot(), Operacion: undefined, Pago: undefined } as AssociateRequestPayloadSnapshot;
    const result = classifyHistoricalSnapshot({ status: AssociateIntegrationStatus.PENDING, attempts: 0, attemptHistoryCount: 0, requestPayloadSnapshot: snapshot });
    expect(result.category).toBe("NEVER_SENT");
    expect(result.canPrepareWithContract).toBe(false);
    expect(result.requiresReconciliation).toBe(true);
  });

  it("clasifica en proceso, retryable y fallidas enviadas", () => {
    expect(classifyHistoricalSnapshot({ status: AssociateIntegrationStatus.PROCESSING, attempts: 1, attemptHistoryCount: 1, requestPayloadSnapshot: paidSnapshot() }).category).toBe("IN_FLIGHT");
    expect(classifyHistoricalSnapshot({ status: AssociateIntegrationStatus.RETRYABLE, attempts: 1, attemptHistoryCount: 1, requestPayloadSnapshot: paidSnapshot() }).category).toBe("RETRYABLE_SENT");
    expect(classifyHistoricalSnapshot({ status: AssociateIntegrationStatus.FAILED, attempts: 2, attemptHistoryCount: 2, requestPayloadSnapshot: paidSnapshot() }).category).toBe("FAILED_SENT");
  });
});
