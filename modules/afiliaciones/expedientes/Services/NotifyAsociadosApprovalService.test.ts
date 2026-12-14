import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sendMail: vi.fn(),
  findApplication: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: { membershipApplication: { findUnique: mocks.findApplication } },
}));

vi.mock("@/modules/shared/Services/MailService", () => ({
  MailService: class {
    sendMail = mocks.sendMail;
  },
}));

import { NotifyAsociadosApprovalService } from "./NotifyAsociadosApprovalService";

function application() {
  return {
    id: 7,
    applicationCode: "APP-7",
    documentType: "DNI",
    documentNumber: "12345678",
    person: { firstName: "Ana", paternalLastName: "Pérez" },
    validations: [
      {
        id: 12,
        status: "APPROVED",
        department: { code: "ASOCIADOS" },
        validatedBy: { person: { firstName: "Liset", paternalLastName: "Otoya" } },
      },
    ],
  };
}

describe("NotifyAsociadosApprovalService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findApplication.mockResolvedValue(application());
  });

  it("envía el aviso a los dos correos en 'Para' con datos y enlace del expediente", async () => {
    await new NotifyAsociadosApprovalService().execute(7);

    expect(mocks.findApplication).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 7 } }),
    );
    expect(mocks.sendMail).toHaveBeenCalledOnce();
    const mail = mocks.sendMail.mock.calls[0][0];
    expect(mail.to).toBe("lesly.alvarado@iimp.org.pe, asistente.sig@iimp.org.pe");
    expect(mail.subject).toContain("Aprobación pendiente de revisión");
    expect(mail.subject).toContain("Ana Pérez");
    expect(mail.html).toContain("DNI 12345678");
    expect(mail.html).not.toContain("APP-7");
    expect(mail.html).toContain("Liset Otoya");
    expect(mail.html).toContain("/intranet/expedientes?applicationId=7");
  });

  it("no envía nada cuando el expediente no existe", async () => {
    mocks.findApplication.mockResolvedValue(null);

    await new NotifyAsociadosApprovalService().execute(999);

    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it("envía aviso de revisión pendiente por Logística o Atención al Asociado", async () => {
    mocks.findApplication.mockResolvedValue({ ...application(), person: { firstName: "Ana", paternalLastName: "Pérez" } });
    const service = new NotifyAsociadosApprovalService();

    await service.executePendingReview(7, "LOGISTICA", "Rosa León");

    expect(mocks.sendMail).toHaveBeenCalledOnce();
    const mail = mocks.sendMail.mock.calls[0][0];
    expect(mail.to).toBe("lesly.alvarado@iimp.org.pe, asistente.sig@iimp.org.pe");
    expect(mail.subject).toContain("Revisión pendiente de Logística");
    expect(mail.html).toContain("pendiente de revisión por <strong>Logística</strong>");
    expect(mail.html).not.toContain("Rosa León");
    expect(mail.html).not.toContain("Enviado por");
    expect(mail.html).toContain("DNI 12345678");
    expect(mail.html).not.toContain("APP-7");
    expect(mail.html).toContain("/intranet/expedientes?applicationId=7");

    await service.executePendingReview(7, "ASOCIADOS");
    expect(mocks.sendMail).toHaveBeenCalledTimes(2);
    expect(mocks.sendMail.mock.calls[1][0].to).toBe("asociados@iimp.org.pe, liset.otoya@iimp.org.pe, helen.loaiza@iimp.org.pe");
    expect(mocks.sendMail.mock.calls[1][0].subject).toContain("Revisión pendiente de Atención al Asociado");

    await service.executePendingReview(7, "COMITE", "Rosa León", ["rgaray@rgblasting.pe", "extra@example.com"]);
    expect(mocks.sendMail.mock.calls[2][0].to).toBe("rgaray@rgblasting.pe, extra@example.com");
    expect(mocks.sendMail.mock.calls[2][0].subject).toContain("Revisión pendiente de Comité");
  });
});
