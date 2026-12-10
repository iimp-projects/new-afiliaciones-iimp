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
    expect(mail.html).toContain("APP-7");
    expect(mail.html).toContain("Liset Otoya");
    expect(mail.html).toContain("/intranet/expedientes?applicationId=7");
  });

  it("no envía nada cuando el expediente no existe", async () => {
    mocks.findApplication.mockResolvedValue(null);

    await new NotifyAsociadosApprovalService().execute(999);

    expect(mocks.sendMail).not.toHaveBeenCalled();
  });
});
