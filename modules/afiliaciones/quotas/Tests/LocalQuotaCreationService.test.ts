import { describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { LocalQuotaCreationError, LocalQuotaCreationService } from "../Services/LocalQuotaCreationService";

const KEY = "local-key-1234567890";

function person(overrides: Record<string, unknown> = {}) {
  return {
    id: 7,
    firstName: "Ana",
    paternalLastName: "Perez",
    maternalLastName: "Gomez",
    documentType: "DNI",
    documentNumber: "12345678",
    sieAssociateRecords: [
      { externalCode: "00212", linkStatus: "LINKED", sourceType: "A", vigente: true, category: { code: "A", mappedAffiliateType: "ACTIVE" } },
    ],
    ...overrides,
  };
}

function createdRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 10,
    sourceKey: "AFILIACIONES|hash|CUOTA|2027|1",
    personId: 7,
    institutionalCode: "00212",
    concept: "CUOTA",
    quotaNumber: 1,
    year: 2027,
    currency: "S/",
    amount: new Prisma.Decimal("150.00"),
    accountingStatus: "PENDIENTE",
    membershipType: "A",
    periodStart: new Date("2027-01-01T00:00:00.000Z"),
    periodEnd: new Date("2027-12-31T00:00:00.000Z"),
    paidAt: null,
    serviceReferences: { origin: "AFILIACIONES_LOCAL", idempotencyKey: KEY, tariff: { id: 1, year: 2027, membershipCategory: "ACTIVO", variant: "STANDARD", amount: "150.00", currency: "S/", source: "MANUAL", status: "ACTIVE" } },
    ...overrides,
  };
}

function setup(overrides: Record<string, unknown> = {}) {
  const associateQuota = {
    findFirst: vi.fn().mockResolvedValue(null),
    findUnique: vi.fn().mockResolvedValue(null),
    create: vi.fn().mockResolvedValue(createdRow()),
  };
  const db = {
    person: { findUnique: vi.fn().mockResolvedValue(person()) },
    associateQuota,
    quotaTariff: { findFirst: vi.fn().mockResolvedValue({ id: 1, year: 2027, membershipCategory: "ACTIVO", variant: "STANDARD", amount: new Prisma.Decimal("150.00"), currency: "PEN", source: "MANUAL", status: "ACTIVE", updatedAt: new Date() }) },
    auditLog: { create: vi.fn().mockResolvedValue({ id: 1 }) },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(db)),
  };
  Object.assign(db, overrides);
  const service = new LocalQuotaCreationService(db as never);
  return { service, db, associateQuota };
}

const validInput = { idempotencyKey: KEY, concept: "CUOTA", year: 2027, amount: 150, currency: "S/" };

describe("LocalQuotaCreationService", () => {
  it("persiste la cuota local con auditoria y sin SIE", async () => {
    const { service, db, associateQuota } = setup();

    const result = await service.create(7, { id: 42 }, validInput, "corr-local-1");

    expect(result.idempotent).toBe(false);
    expect(result.syncStatus).toBe("SYNCED");
    expect(result.preview.anio).toBe(2027);
    expect(result.preview.importe).toBe("150.00");
    expect(associateQuota.create).toHaveBeenCalledTimes(1);
    const data = associateQuota.create.mock.calls[0][0].data as Record<string, unknown>;
    expect(String(data.sourceKey)).toMatch(/^AFILIACIONES\|/);
    expect(data.provider).toBe("AFILIACIONES");
    expect(data.serviceReferences).toMatchObject({ idempotencyKey: KEY });
    expect(db.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: "QUOTA_LOCAL_CREATE", userId: 42 }),
    }));
  });

  it("permite asociados exclusivamente locales sin codigo institucional", async () => {
    const { service, db, associateQuota } = setup();
    db.person.findUnique.mockResolvedValue(person({ sieAssociateRecords: [] }));

    const result = await service.create(7, { id: 42 }, validInput, "corr-local-2");

    expect(result.identity.institutionalCode).toBe("");
    const data = associateQuota.create.mock.calls[0][0].data as Record<string, unknown>;
    expect(data.institutionalCode).toBeNull();
  });

  it("es idempotente cuando se repite la misma clave", async () => {
    const { service, associateQuota } = setup();
    associateQuota.findUnique.mockResolvedValue(createdRow({ serviceReferences: { origin: "AFILIACIONES_LOCAL", idempotencyKey: KEY } }));

    const result = await service.create(7, { id: 42 }, validInput, "corr-local-3");

    expect(result.idempotent).toBe(true);
    expect(associateQuota.create).not.toHaveBeenCalled();
  });

  it("rechaza una clave distinta sobre la misma obligacion (duplicado)", async () => {
    const { service, associateQuota } = setup();
    associateQuota.findUnique.mockResolvedValue(createdRow({ serviceReferences: { origin: "AFILIACIONES_LOCAL", idempotencyKey: "otra-clave-123456789" } }));

    await expect(service.create(7, { id: 42 }, validInput, "corr-local-4"))
      .rejects.toMatchObject({ code: "DUPLICATE_QUOTA", status: 409 });
  });

  it("resuelve carreras de concurrencia mediante la restriccion unica", async () => {
    const { service, associateQuota } = setup();
    associateQuota.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(createdRow({ serviceReferences: { origin: "AFILIACIONES_LOCAL", idempotencyKey: KEY } }));
    associateQuota.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("Unique constraint", {
      code: "P2002",
      clientVersion: "test",
    }));

    const result = await service.create(7, { id: 42 }, validInput, "corr-local-5");
    expect(result.idempotent).toBe(true);
  });

  it("valida importe, moneda y clave de idempotencia", async () => {
    const { service } = setup();
    await expect(service.create(7, { id: 42 }, { ...validInput, amount: -1 }, "c")).rejects.toBeInstanceOf(LocalQuotaCreationError);
    await expect(service.create(7, { id: 42 }, { ...validInput, currency: "EUR" }, "c")).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(service.create(7, { id: 42 }, { idempotencyKey: "short" }, "c")).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  it("informa cuando el asociado no existe", async () => {
    const { service, db } = setup();
    db.person.findUnique.mockResolvedValue(null);
    await expect(service.create(7, { id: 42 }, validInput, "c")).rejects.toMatchObject({ code: "PERSON_NOT_FOUND", status: 404 });
  });

  it("exige tarifa institucional activa y rechaza importes que no coinciden", async () => {
    const missing = setup();
    missing.db.quotaTariff.findFirst.mockResolvedValue(null);
    await expect(missing.service.create(7, { id: 42 }, validInput, "c-tariff")).rejects.toMatchObject({ code: "TARIFF_NOT_FOUND", status: 409 });
    const { service } = setup();
    await expect(service.create(7, { id: 42 }, { ...validInput, amount: 151 }, "c-amount")).rejects.toMatchObject({ code: "AMOUNT_MISMATCH", status: 400 });
  });

  it("reutiliza la tarifa institucional vigente para ejercicios futuros sin tarifa propia", async () => {
    const { service, db, associateQuota } = setup();
    associateQuota.create.mockResolvedValue(createdRow({
      year: 2040,
      sourceKey: "AFILIACIONES|hash|CUOTA|2040|1",
      periodStart: new Date("2040-01-01T00:00:00.000Z"),
      periodEnd: new Date("2040-12-31T00:00:00.000Z"),
      serviceReferences: { origin: "AFILIACIONES_LOCAL", idempotencyKey: "local-key-2040-1234567890", tariff: { id: 9, year: 2029, membershipCategory: "ACTIVO", variant: "STANDARD", amount: "150.00", currency: "S/", source: "MANUAL", status: "ACTIVE", fallback: true } },
    }));
    db.quotaTariff.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 9, year: 2029, membershipCategory: "ACTIVO", variant: "STANDARD", amount: new Prisma.Decimal("150.00"), currency: "PEN", source: "MANUAL", status: "ACTIVE", updatedAt: new Date() });

    const result = await service.create(7, { id: 42 }, { ...validInput, year: 2040, idempotencyKey: "local-key-2040-1234567890" }, "c-fallback");

    expect(result.preview.anio).toBe(2040);
    expect(result.preview.importe).toBe("150.00");
    const data = associateQuota.create.mock.calls[0][0].data as Record<string, unknown>;
    expect(data.year).toBe(2040);
    expect(data.serviceReferences).toMatchObject({ tariff: expect.objectContaining({ year: 2029, amount: "150.00", fallback: true }) });
  });

  it("sugiere el siguiente periodo a partir de la ultima cuota local", async () => {
    const { service, associateQuota } = setup();
    associateQuota.findFirst.mockResolvedValue({
      year: 2026,
      currency: "S/",
      amount: new Prisma.Decimal("150.00"),
      membershipType: "A",
      periodEnd: new Date("2026-12-31T00:00:00.000Z"),
    });

    const preview = await service.preview(7);
    expect(preview.preview.anio).toBe(2027);
    expect(preview.preview.importe).toBe("150.00");
    expect(preview.preview.puede).toBe(true);
  });
});
