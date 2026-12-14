import { afterEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { InstitutionalIncorporationCodeCoordinator } from "../Services/InstitutionalIncorporationCodeCoordinator";
import { InstitutionalCodeGenerationError } from "../Services/InstitutionalAssociateCodeService";

const completedApplication = {
  id: 42,
  personId: 7,
  status: "COMPLETED",
  deletedAt: null,
  affiliateType: "ACTIVE",
  associateIntegration: null,
};

function buildDb(application: unknown = completedApplication) {
  return {
    membershipApplication: { findUnique: vi.fn().mockResolvedValue(application) },
    sieAssociateRecord: { findFirst: vi.fn().mockResolvedValue(null) },
    membershipValidation: { findFirst: vi.fn().mockResolvedValue(null) },
    auditLog: { create: vi.fn().mockResolvedValue({ id: 1 }) },
    operationalAlertTracking: {
      upsert: vi.fn().mockResolvedValue({ id: 1 }),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  } as unknown as PrismaClient;
}

afterEach(() => {
  delete process.env.INSTITUTIONAL_ASSOCIATE_CODE_GENERATION_ENABLED;
});

describe("InstitutionalIncorporationCodeCoordinator", () => {
  it("no lee ni escribe cuando la generación está deshabilitada", async () => {
    process.env.INSTITUTIONAL_ASSOCIATE_CODE_GENERATION_ENABLED = "false";
    const db = buildDb();
    const generator = { generate: vi.fn() };
    const result = await new InstitutionalIncorporationCodeCoordinator(db, generator).ensureCodeForCompletedApplication(42, {
      sourceEvent: "APPLICATION_STATUS_CALCULATOR",
    });
    expect(result).toEqual({ status: "DISABLED" });
    expect(db.membershipApplication.findUnique).not.toHaveBeenCalled();
    expect(generator.generate).not.toHaveBeenCalled();
  });

  it("no genera si la postulación no está completada", async () => {
    process.env.INSTITUTIONAL_ASSOCIATE_CODE_GENERATION_ENABLED = "true";
    const db = buildDb({ ...completedApplication, status: "PENDING" });
    const generator = { generate: vi.fn() };
    const result = await new InstitutionalIncorporationCodeCoordinator(db, generator).ensureCodeForCompletedApplication(42, {
      sourceEvent: "APPLICATION_STATUS_CALCULATOR",
    });
    expect(result.status).toBe("NOT_ELIGIBLE");
    expect(generator.generate).not.toHaveBeenCalled();
  });

  it("devuelve el código de integración SIE existente sin generar", async () => {
    process.env.INSTITUTIONAL_ASSOCIATE_CODE_GENERATION_ENABLED = "true";
    const db = buildDb({
      ...completedApplication,
      associateIntegration: { status: "SYNCED", externalAssociateCode: 452 },
    });
    const generator = { generate: vi.fn().mockResolvedValue({ code: "12640", created: true, sequenceId: 1, recordId: 9 }) };
    const result = await new InstitutionalIncorporationCodeCoordinator(db, generator).ensureCodeForCompletedApplication(42, {
      sourceEvent: "APPLICATION_STATUS_CALCULATOR",
    });
    expect(result).toEqual({ status: "GENERATED", code: "12640", reason: undefined });
    expect(generator.generate).toHaveBeenCalledOnce();
  });

  it("genera con actor técnico y origen auditable", async () => {
    process.env.INSTITUTIONAL_ASSOCIATE_CODE_GENERATION_ENABLED = "true";
    const db = buildDb();
    const generator = {
      generate: vi.fn().mockResolvedValue({ code: "00101", created: true, sequenceId: 1, recordId: 9 }),
    };
    const result = await new InstitutionalIncorporationCodeCoordinator(db, generator).ensureCodeForCompletedApplication(42, {
      sourceEvent: "PAYMENT_CONFIRMATION",
      authorizedByUserId: 5,
    });
    expect(result).toEqual({ status: "GENERATED", code: "00101", reason: undefined });
    expect(generator.generate).toHaveBeenCalledWith(
      expect.objectContaining({
        personId: 7,
        incorporationKey: "APPLICATION:42",
        applicationId: 42,
        sourceType: "A",
        incorporationType: "NEW",
        actor: { system: true, source: "PAYMENT_CONFIRMATION", authorizedByUserId: 5 },
      }),
    );
  });

  it("usa REINGRESO con referencia de Comité cuando la persona tiene historial terminal", async () => {
    process.env.INSTITUTIONAL_ASSOCIATE_CODE_GENERATION_ENABLED = "true";
    const db = buildDb();
    (db as any).sieAssociateRecord.findFirst.mockResolvedValue({ id: 1 });
    (db as any).membershipValidation.findFirst.mockResolvedValue({ id: 77 });
    const generator = {
      generate: vi.fn().mockResolvedValue({ code: "00102", created: true, sequenceId: 1, recordId: 11 }),
    };
    const result = await new InstitutionalIncorporationCodeCoordinator(db, generator).ensureCodeForCompletedApplication(42, {
      sourceEvent: "REVIEW_COMITE",
      authorizedByUserId: 5,
    });
    expect(result.status).toBe("GENERATED");
    expect(generator.generate).toHaveBeenCalledWith(
      expect.objectContaining({ incorporationType: "REINGRESO", authorizationReference: "COMMITTEE:77" }),
    );
  });

  it("no emite código si hay historial terminal pero aún no hay aprobación de Comité", async () => {
    process.env.INSTITUTIONAL_ASSOCIATE_CODE_GENERATION_ENABLED = "true";
    const db = buildDb();
    (db as any).sieAssociateRecord.findFirst.mockResolvedValue({ id: 1 });
    (db as any).membershipValidation.findFirst.mockResolvedValue(null);
    const generator = { generate: vi.fn() };
    const result = await new InstitutionalIncorporationCodeCoordinator(db, generator).ensureCodeForCompletedApplication(42, {
      sourceEvent: "PAYMENT_CONFIRMATION",
    });
    expect(result).toEqual({ status: "PENDING_REVIEW", reason: "REINGRESO_COMMITTEE_REQUIRED" });
    expect(generator.generate).not.toHaveBeenCalled();
  });

  it("registra pendiente y no rompe el flujo ante un bloqueo del generador", async () => {
    process.env.INSTITUTIONAL_ASSOCIATE_CODE_GENERATION_ENABLED = "true";
    const db = buildDb();
    const generator = {
      generate: vi.fn().mockRejectedValue(
        new InstitutionalCodeGenerationError("múltiples códigos", "MULTIPLE_HISTORICAL_CODES"),
      ),
    };
    const result = await new InstitutionalIncorporationCodeCoordinator(db, generator).ensureCodeForCompletedApplication(42, {
      sourceEvent: "PAYMENT_CONFIRMATION",
    });
    expect(result).toEqual({ status: "PENDING_REVIEW", reason: "MULTIPLE_HISTORICAL_CODES" });
    expect(db.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "INSTITUTIONAL_CODE_ASSIGNMENT_PENDING",
          entityId: "42",
        }),
      }),
    );
    expect(db.operationalAlertTracking.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { alertKey: "INSTITUTIONAL_CODE_PENDING:42" },
        create: expect.objectContaining({ type: "INSTITUTIONAL_CODE_PENDING", severity: "HIGH" }),
      }),
    );
  });

  it("recupera una asignación pendiente en un segundo intento y resuelve la alerta", async () => {
    process.env.INSTITUTIONAL_ASSOCIATE_CODE_GENERATION_ENABLED = "true";
    const db = buildDb();
    const generator = {
      generate: vi
        .fn()
        .mockRejectedValueOnce(new InstitutionalCodeGenerationError("falló temporalmente", "SEQUENCE_DISABLED"))
        .mockResolvedValueOnce({ code: "12615", created: true, sequenceId: 1, recordId: 10 }),
    };
    const coordinator = new InstitutionalIncorporationCodeCoordinator(db, generator);

    const first = await coordinator.ensureCodeForCompletedApplication(42, { sourceEvent: "PAYMENT_CONFIRMATION" });
    expect(first.status).toBe("PENDING_REVIEW");
    expect(db.operationalAlertTracking.upsert).toHaveBeenCalled();

    const second = await coordinator.ensureCodeForCompletedApplication(42, { sourceEvent: "PAYMENT_CONFIRMATION_RETRY" });
    expect(second).toEqual({ status: "GENERATED", code: "12615", reason: undefined });
    expect(db.operationalAlertTracking.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { alertKey: "INSTITUTIONAL_CODE_PENDING:42", status: { not: "RESOLVED" } },
        data: expect.objectContaining({ status: "RESOLVED" }),
      }),
    );
  });
});
