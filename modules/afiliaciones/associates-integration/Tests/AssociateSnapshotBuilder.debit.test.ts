import { describe, expect, it } from "vitest";
import { AssociateIntegrationSnapshotBuilder } from "../Services/AssociateIntegrationSnapshotBuilder";

const identity = {
  TipoDocumento: "1" as const,
  NumDocumento: "72183002",
  Nombres: "Max",
  ApellidoPaterno: "Ichijaya",
  ApellidoMaterno: "Sanchez",
  Direccion: "Av. Costa Azul",
  Telefono: "987654321",
  Email: "max@example.com",
  TipoFacturacion: "03" as const,
  TipDocFacturacion: "1" as const,
  NumDocFacturacion: "72183002",
  ApellidoPaternoFact: "Ichijaya",
  ApellidoMaternoFact: "Sanchez",
  NombresFact: "Max",
  DirFacturacion: "Av. Costa Azul",
};

describe("AssociateIntegrationSnapshotBuilder — débito", () => {
  const builder = new AssociateIntegrationSnapshotBuilder();
  it("no inventa un TipoPago para tarjeta de débito: la integración queda pendiente", () => {
    expect(() => builder.active(identity, new Date("2026-12-07T15:00:00Z"), { registration: 150, monthlyFee: 150 }, { id: 7, cardType: "D" })).toThrow(/débito/i);
  });
  it("mantiene TipoPago 5 para crédito", () => {
    const snapshot = builder.active(identity, new Date("2026-12-07T15:00:00Z"), { registration: 150, monthlyFee: 150 }, { id: 7, cardType: "C" });
    expect(snapshot.Pago?.TipoPago).toBe(5);
  });
});
