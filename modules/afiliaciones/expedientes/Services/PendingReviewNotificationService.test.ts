import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  findFirst: vi.fn(),
  count: vi.fn(),
  auditCreate: vi.fn(),
  auditFindMany: vi.fn(),
  applicationFindMany: vi.fn(),
  applicationFindUnique: vi.fn(),
  executePendingReview: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    membershipValidation: { findMany: mocks.findMany, findFirst: mocks.findFirst, count: mocks.count },
    auditLog: { create: mocks.auditCreate, findMany: mocks.auditFindMany },
    membershipApplication: { findMany: mocks.applicationFindMany, findUnique: mocks.applicationFindUnique },
  },
}));

import {
  PendingReviewNotificationError,
  PendingReviewNotificationService,
  isPendingReviewArea,
} from "./PendingReviewNotificationService";

describe("PendingReviewNotificationService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auditCreate.mockResolvedValue({ id: 1 });
    mocks.auditFindMany.mockResolvedValue([]);
    mocks.applicationFindMany.mockResolvedValue([]);
    mocks.applicationFindUnique.mockResolvedValue({
      status: "UNDER_EVALUACION",
      affiliateType: "ACTIVE",
      validations: [
        { status: "APPROVED", department: { code: "LOGISTICA" } },
        { status: "APPROVED", department: { code: "ASOCIADOS" } },
      ],
      approvals: [{ status: "APPROVED" }, { status: "APPROVED" }],
    });
    mocks.executePendingReview.mockResolvedValue(undefined);
    mocks.count.mockResolvedValue(1);
    mocks.findMany.mockResolvedValue([
      {
        status: "PENDING",
        createdAt: new Date("2026-12-01T10:00:00Z"),
        updatedAt: new Date("2026-12-02T10:00:00Z"),
        department: { code: "LOGISTICA", name: "Logística" },
        application: {
          id: 50,
          applicationCode: "APP-50",
          documentType: "DNI",
          documentNumber: "12345678",
          affiliateType: "ACTIVE",
          status: "UNDER_EVALUACION",
          submittedAt: new Date("2026-12-01T09:00:00Z"),
          person: { firstName: "Ana", paternalLastName: "Pérez", maternalLastName: "Soto" },
        },
      },
    ]);
  });

  it("lista pendientes de Logística y Atención al Asociado con datos del postulante", async () => {
    const result = await new PendingReviewNotificationService().listPending();
    expect(mocks.findMany).toHaveBeenCalledOnce();
    expect(mocks.findMany).toHaveBeenCalledWith(expect.objectContaining({ orderBy: { updatedAt: "desc" } }));
    expect(result.data).toEqual([
      expect.objectContaining({
        applicationId: 50,
        applicationCode: "APP-50",
        applicantName: "Ana Pérez Soto",
        area: "LOGISTICA",
        areaLabel: "Logística",
        documentNumber: "12345678",
        applicationStatus: "UNDER_EVALUACION",
        sendCount: 0,
      }),
    ]);
    expect(result.meta).toEqual({ page: 1, pageSize: 10, total: 1, totalPages: 1 });
  });

  it("cuenta cuántas veces se envió el correo por expediente y área", async () => {
    mocks.auditFindMany.mockResolvedValueOnce([
      { entityId: "50", newValues: { area: "LOGISTICA" } },
      { entityId: "50", newValues: { area: "LOGISTICA" } },
    ]);
    const result = await new PendingReviewNotificationService().listPending();
    expect(result.data[0].sendCount).toBe(2);
  });

  it("aplica filtros y paginación de 10 en 10", async () => {
    mocks.findMany.mockResolvedValueOnce(Array.from({ length: 25 }, (_, index) => ({
      status: "PENDING",
      createdAt: new Date("2026-12-01T10:00:00Z"),
      updatedAt: new Date("2026-12-02T10:00:00Z"),
      department: { code: "ASOCIADOS", name: "Atención al Asociado" },
      application: {
        id: 50 + index,
        applicationCode: `APP-${50 + index}`,
        documentType: "DNI",
        documentNumber: "12345678",
        affiliateType: "STUDENT",
        status: "UNDER_EVALUACION",
        submittedAt: new Date("2026-12-01T09:00:00Z"),
        person: { firstName: "Ana", paternalLastName: "Pérez", maternalLastName: "Soto" },
        validations: [],
        approvals: [],
      },
    })));
    const result = await new PendingReviewNotificationService().listPending({
      search: "APP-50",
      area: "ASOCIADOS",
      status: "UNDER_EVALUACION",
      modality: "STUDENT",
      validationStatus: "PENDING",
      logisticValidation: "APPROVED",
      associateValidation: "APPROVED",
      endorsementStatus: "APPROVED",
      dateFrom: "2026-12-01",
      dateTo: "2026-12-31",
      orderBy: "oldest",
      page: 3,
    });
    expect(mocks.findMany).toHaveBeenCalledWith(expect.objectContaining({ orderBy: { updatedAt: "asc" } }));
    const where = mocks.findMany.mock.calls[0][0].where;
    expect(where.status).toBe("PENDING");
    expect(where.department).toEqual({ code: "ASOCIADOS" });
    expect(where.application.status).toBe("UNDER_EVALUACION");
    expect(where.application.affiliateType).toBe("STUDENT");
    expect(where.application.submittedAt).toEqual({ gte: new Date("2026-12-01T00:00:00.000Z"), lte: new Date("2026-12-31T23:59:59.999Z") });
    expect(where.application.AND).toEqual(expect.arrayContaining([
      { validations: { some: { department: { code: "LOGISTICA" }, status: "APPROVED" } } },
      { validations: { some: { department: { code: "ASOCIADOS" }, status: "APPROVED" } } },
      { approvals: { some: { status: "APPROVED" } } },
    ]));
    expect(result.data).toHaveLength(5);
    expect(result.meta).toEqual({ page: 3, pageSize: 10, total: 25, totalPages: 3 });
  });

  it("envía el correo solo si el expediente sigue pendiente en el área", async () => {
    mocks.findFirst.mockResolvedValueOnce({ status: "PENDING" });
    const notifier = { executePendingReview: mocks.executePendingReview };
    const service = new PendingReviewNotificationService(notifier);

    await service.notify(50, "LOGISTICA", "Rosa León");

    expect(mocks.executePendingReview).toHaveBeenCalledWith(50, "LOGISTICA", "Rosa León", ["lesly.alvarado@iimp.org.pe", "asistente.sig@iimp.org.pe"]);
    expect(mocks.auditCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        action: "PENDING_REVIEW_EMAIL_SENT",
        newValues: expect.objectContaining({ recipients: ["lesly.alvarado@iimp.org.pe", "asistente.sig@iimp.org.pe"] }),
      }),
    }));
  });

  it("permite elegir destinatarios personalizados y valida correos", async () => {
    mocks.findFirst.mockResolvedValueOnce({ status: "PENDING" });
    const service = new PendingReviewNotificationService({ executePendingReview: mocks.executePendingReview });
    await service.notify(50, "ASOCIADOS", "Rosa León", "SINGLE", ["Otro@Example.com", "asociados@iimp.org.pe"]);
    expect(mocks.executePendingReview).toHaveBeenCalledWith(50, "ASOCIADOS", "Rosa León", ["otro@example.com", "asociados@iimp.org.pe"]);

    mocks.findFirst.mockResolvedValueOnce({ status: "PENDING" });
    await expect(service.notify(50, "COMITE", "Rosa León", "SINGLE", ["correo-invalido"])).rejects.toMatchObject({ status: 400 });
  });

  it("bloquea el envío al Comité si faltan aprobaciones previas de Logística, Asociados o Avales", async () => {
    mocks.findFirst.mockResolvedValueOnce({ status: "PENDING" });
    mocks.applicationFindUnique.mockResolvedValueOnce({
      affiliateType: "ACTIVE",
      validations: [
        { status: "APPROVED", department: { code: "LOGISTICA" } },
        { status: "PENDING", department: { code: "ASOCIADOS" } },
      ],
      approvals: [{ status: "APPROVED" }, { status: "APPROVED" }],
    });
    const service = new PendingReviewNotificationService({ executePendingReview: mocks.executePendingReview });
    await expect(service.notify(50, "COMITE", "Rosa León")).rejects.toMatchObject({ status: 409 });
    expect(mocks.executePendingReview).not.toHaveBeenCalled();
  });

  it("oculta pendientes de Comité que aún no tienen Logística, Asociados y Avales aprobados", async () => {
    mocks.findMany.mockResolvedValueOnce([
      {
        status: "PENDING",
        createdAt: new Date("2026-12-01T10:00:00Z"),
        updatedAt: new Date("2026-12-02T10:00:00Z"),
        department: { code: "COMITE", name: "Comité" },
        application: {
          id: 70,
          applicationCode: "APP-70",
          documentType: "DNI",
          documentNumber: "12345670",
          affiliateType: "ACTIVE",
          status: "UNDER_EVALUACION",
          submittedAt: new Date("2026-12-01T09:00:00Z"),
          person: { firstName: "Luis", paternalLastName: "Paz", maternalLastName: "Soto" },
          validations: [
            { status: "APPROVED", department: { code: "LOGISTICA" } },
            { status: "PENDING", department: { code: "ASOCIADOS" } },
          ],
          approvals: [{ status: "APPROVED" }, { status: "APPROVED" }],
        },
      },
    ]);
    const result = await new PendingReviewNotificationService().listPending();
    expect(result.data).toHaveLength(0);
  });

  it("oculta pendientes de Comité cuando el expediente está en subsanación o con áreas solo subsanadas", async () => {
    const base = {
      status: "PENDING",
      createdAt: new Date("2026-12-01T10:00:00Z"),
      updatedAt: new Date("2026-12-02T10:00:00Z"),
      department: { code: "COMITE", name: "Comité" },
    };
    const application = {
      id: 71,
      applicationCode: "APP-71",
      documentType: "DNI",
      documentNumber: "12345671",
      affiliateType: "ACTIVE",
      submittedAt: new Date("2026-12-01T09:00:00Z"),
      person: { firstName: "Luis", paternalLastName: "Paz", maternalLastName: "Soto" },
      approvals: [{ status: "APPROVED" }, { status: "APPROVED" }],
    };
    mocks.findMany.mockResolvedValueOnce([
      {
        ...base,
        application: {
          ...application,
          status: "RESOLVED",
          validations: [
            { status: "APPROVED", department: { code: "LOGISTICA" } },
            { status: "APPROVED", department: { code: "ASOCIADOS" } },
          ],
        },
      },
      {
        ...base,
        application: {
          ...application,
          id: 72,
          status: "UNDER_EVALUACION",
          validations: [
            { status: "RESOLVED", department: { code: "LOGISTICA" } },
            { status: "APPROVED", department: { code: "ASOCIADOS" } },
          ],
        },
      },
    ]);
    const result = await new PendingReviewNotificationService().listPending();
    expect(result.data).toHaveLength(0);
  });

  it("rechaza envío si el área ya no está pendiente o no existe", async () => {
    mocks.findFirst.mockResolvedValueOnce({ status: "APPROVED" });
    const service = new PendingReviewNotificationService({ executePendingReview: mocks.executePendingReview });
    await expect(service.notify(50, "ASOCIADOS")).rejects.toBeInstanceOf(PendingReviewNotificationError);
    expect(mocks.executePendingReview).not.toHaveBeenCalled();

    mocks.findFirst.mockResolvedValueOnce(null);
    await expect(service.notify(50, "ASOCIADOS")).rejects.toMatchObject({ status: 404 });
  });

  it("valida las áreas permitidas", () => {
    expect(isPendingReviewArea("LOGISTICA")).toBe(true);
    expect(isPendingReviewArea("ASOCIADOS")).toBe(true);
    expect(isPendingReviewArea("COMITE")).toBe(true);
    expect(isPendingReviewArea("AVALES")).toBe(false);
  });

  it("envía en masa y reporta fallos sin detener el resto", async () => {
    mocks.findFirst.mockResolvedValueOnce({ status: "PENDING" }).mockResolvedValueOnce({ status: "APPROVED" });
    const service = new PendingReviewNotificationService({ executePendingReview: mocks.executePendingReview });
    const result = await service.notifyBulk(
      [{ applicationId: 50, area: "LOGISTICA" }, { applicationId: 51, area: "ASOCIADOS" }, { applicationId: 50, area: "LOGISTICA" }],
      "Rosa León",
      "BULK_SELECTED",
    );
    expect(result).toEqual({
      total: 2,
      sent: 1,
      failed: [expect.objectContaining({ applicationId: 51, area: "ASOCIADOS" })],
    });
    expect(mocks.executePendingReview).toHaveBeenCalledOnce();
    expect(mocks.auditCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        newValues: expect.objectContaining({ mode: "BULK_SELECTED", sentBy: "Rosa León" }),
      }),
    }));
  });

  it("envía a todos los filtrados", async () => {
    mocks.findFirst.mockResolvedValueOnce({ status: "PENDING" });
    mocks.findMany.mockResolvedValueOnce([{ applicationId: 50, department: { code: "ASOCIADOS" } }]);
    const service = new PendingReviewNotificationService({ executePendingReview: mocks.executePendingReview });
    const result = await service.notifyFiltered({ search: "APP-50", area: "ASOCIADOS" }, "Rosa León");
    expect(result).toEqual({ total: 1, sent: 1, failed: [] });
    expect(mocks.executePendingReview).toHaveBeenCalledWith(50, "ASOCIADOS", "Rosa León", ["asociados@iimp.org.pe", "liset.otoya@iimp.org.pe", "helen.loaiza@iimp.org.pe"]);
    expect(mocks.auditCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ newValues: expect.objectContaining({ mode: "BULK_FILTERED" }) }),
    }));
  });

  it("lista historial de envíos con fecha/hora, área, remitente y modo", async () => {
    mocks.auditFindMany.mockResolvedValueOnce([
      {
        id: "log-2",
        entityId: "50",
        createdAt: new Date("2026-12-14T15:30:45.000Z"),
        newValues: { area: "LOGISTICA", sentBy: "Rosa León", mode: "BULK_SELECTED", recipients: ["a@example.com", "b@example.com"] },
      },
    ]);
    mocks.applicationFindMany.mockResolvedValueOnce([
      { id: 50, applicationCode: "APP-50", person: { firstName: "Ana", paternalLastName: "Pérez", maternalLastName: "Soto" } },
    ]);
    const result = await new PendingReviewNotificationService().listHistory({ page: 1 });
    expect(result.meta).toEqual({ page: 1, pageSize: 10, total: 1, totalPages: 1 });
    expect(result.data[0]).toEqual({
      id: "log-2",
      applicationId: 50,
      applicationCode: "APP-50",
      applicantName: "Ana Pérez Soto",
      area: "LOGISTICA",
      areaLabel: "Logística",
      sentAt: "2026-12-14T15:30:45.000Z",
      sentBy: "Rosa León",
      mode: "BULK_SELECTED",
      recipients: ["a@example.com", "b@example.com"],
    });
  });

  it("filtra el historial por expediente para verlo por registro", async () => {
    mocks.auditFindMany.mockResolvedValueOnce([]);
    await new PendingReviewNotificationService().listHistory({ applicationId: 50, page: 1 });
    expect(mocks.auditFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ action: "PENDING_REVIEW_EMAIL_SENT", entity: "MembershipApplication", entityId: "50" }),
    }));
  });
});
