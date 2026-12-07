import { afterEach, describe, expect, it, vi } from "vitest";

const sendMail = vi.hoisted(() => vi.fn());
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail }) } }));
vi.mock("@/lib/config/env", () => ({
  getSmtpConfig: () => ({ host: "smtp.test", port: 587, secure: false, user: "u", pass: "p", from: "from@test" }),
}));

import { MailService } from "./MailService";

describe("MailService — redirección por ambiente", () => {
  afterEach(() => { delete process.env.PAYMENT_ENVIRONMENT; });

  it("LOCAL/QA redirige TO/CC/BCC a la cuenta de pruebas", async () => {
    process.env.PAYMENT_ENVIRONMENT = "LOCAL";
    sendMail.mockResolvedValueOnce({ messageId: "m" });
    await new MailService().sendMail({ to: "real@iimp.org.pe", cc: ["cc@iimp.org.pe"], bcc: ["bcc@iimp.org.pe"], subject: "s", html: "h" });
    const arg = sendMail.mock.calls.at(-1)![0];
    expect(arg.to).toBe("sistemas.ia.iimp@gmail.com");
    expect(arg.cc).toBeUndefined();
    expect(arg.bcc).toBeUndefined();
  });

  it("PRODUCCIÓN conserva destinatarios reales", async () => {
    process.env.PAYMENT_ENVIRONMENT = "PRODUCTION";
    sendMail.mockResolvedValueOnce({ messageId: "m" });
    await new MailService().sendMail({ to: "real@iimp.org.pe", cc: ["cc@iimp.org.pe"], subject: "s", html: "h" });
    const arg = sendMail.mock.calls.at(-1)![0];
    expect(arg.to).toBe("real@iimp.org.pe");
    expect(arg.cc).toEqual(["cc@iimp.org.pe"]);
  });
});
