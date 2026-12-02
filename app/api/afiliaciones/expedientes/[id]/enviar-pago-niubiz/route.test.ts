import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requireApiPermission: vi.fn(),
  preview: vi.fn(),
  sendIfEligible: vi.fn(),
  auditCreate: vi.fn(),
}));

vi.mock("@/modules/auth/context/api-authorization", () => ({
  requireApiPermission: mocks.requireApiPermission,
  apiAuthorizationStatus: (error: unknown, fallback = 500) => {
    const status = (error as { status?: unknown } | null)?.status;
    return typeof status === "number" ? status : fallback;
  },
}));

vi.mock("@/lib/prisma", () => ({
  prisma: { auditLog: { create: mocks.auditCreate } },
}));

vi.mock("@/modules/afiliaciones/payments/Services/IncorporationPaymentRequestEmailService", () => ({
  IncorporationPaymentRequestEmailService: class {
    public preview = mocks.preview;
    public sendIfEligible = mocks.sendIfEligible;
  },
}));

import { GET, POST } from "./route";

const params = Promise.resolve({ id: "7" });
const request = new NextRequest("http://localhost/api/afiliaciones/expedientes/7/enviar-pago-niubiz", { method: "POST" });

function userWithRole(roleSlug: string) {
  return { id: 10, role: { slug: roleSlug }, person: { firstName: "Ana", paternalLastName: "Pérez" } };
}

const preview = {
  fullName: "Ana Pérez Gómez",
  email: "ana@example.com",
  membershipTypeLabel: "Asociado Activo",
  concepts: [{ label: "Derecho de inscripción", amount: 150 }],
  pendingAmount: 150,
  currency: "PEN",
};

describe("GET /api/afiliaciones/expedientes/[id]/enviar-pago-niubiz", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireApiPermission.mockResolvedValue(userWithRole("ATENCION_ASOCIADO"));
    mocks.preview.mockResolvedValue({ ok: true, preview });
  });

  it("devuelve el resumen del postulante y el saldo pendiente", async () => {
    const response = await GET(request, { params });

    expect(response.status).toBe(200);
    expect(mocks.preview).toHaveBeenCalledWith(7);
    expect(await response.json()).toMatchObject({ success: true, data: preview });
  });

  it("mapea los motivos de no elegibilidad", async () => {
    mocks.preview.mockResolvedValue({ ok: false, reason: "ALREADY_PAID" });

    const response = await GET(request, { params });

    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("ya registra los pagos");
  });

  it("bloquea roles no autorizados", async () => {
    mocks.requireApiPermission.mockResolvedValue(userWithRole("LOGISTICA"));

    const response = await GET(request, { params });

    expect(response.status).toBe(403);
    expect(mocks.preview).not.toHaveBeenCalled();
  });
});

describe("POST /api/afiliaciones/expedientes/[id]/enviar-pago-niubiz", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireApiPermission.mockResolvedValue(userWithRole("ATENCION_ASOCIADO"));
    mocks.sendIfEligible.mockResolvedValue({ sent: true });
    mocks.auditCreate.mockResolvedValue({ id: "audit-1" });
  });

  it("reenvía el correo de pago en línea Niubiz y audita al administrador", async () => {
    const response = await POST(request, { params });

    expect(response.status).toBe(200);
    expect(mocks.sendIfEligible).toHaveBeenCalledWith(7, { forceResend: true, mode: "APPROVAL" });
    expect(mocks.auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 10,
          action: "PAYMENT_REQUEST_NIUBIZ_RESENT",
          entity: "MembershipApplication",
          entityId: "7",
          newValues: { channel: "NIUBIZ_ONLINE", result: "SENT" },
        }),
      }),
    );
    expect(await response.json()).toMatchObject({ success: true });
  });

  it("no envía cuando el expediente no está apto para pago", async () => {
    mocks.sendIfEligible.mockResolvedValue({ sent: false, reason: "NOT_READY_FOR_PAYMENT" });

    const response = await POST(request, { params });

    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("apto para pago");
    expect(mocks.auditCreate).not.toHaveBeenCalled();
  });

  it("oculta y bloquea la acción para roles no autorizados", async () => {
    mocks.requireApiPermission.mockResolvedValue(userWithRole("COMITE_EVALUADOR"));

    const response = await POST(request, { params });

    expect(response.status).toBe(403);
    expect(mocks.sendIfEligible).not.toHaveBeenCalled();
  });

  it("mantiene el 401 de la capa de autorización", async () => {
    mocks.requireApiPermission.mockRejectedValue(Object.assign(new Error("No autenticado."), { status: 401 }));

    const response = await POST(request, { params });

    expect(response.status).toBe(401);
    expect(mocks.sendIfEligible).not.toHaveBeenCalled();
  });
});
