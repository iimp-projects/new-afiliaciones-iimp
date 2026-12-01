/**
 * Manual-only SMTP preview sender. It never imports domain services or reads
 * the database. Run explicitly with TEST_EMAIL_RECIPIENT and --send.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import "dotenv/config";
import { MailService } from "@/modules/shared/Services/MailService";
import { generateEmailPreviews } from "./generate-email-previews";

const generalRecipient = "max.ichajaya@gmail.com";
const sponsorRecipients = ["max.ichajaya@iimp.org.pe", "max.ichajaya2@gmail.com"];
const allowedRecipients = new Set([generalRecipient, ...sponsorRecipients]);
const cases = [
  ["01-confirmacion-solicitud.html", "Confirmación de solicitud", [generalRecipient]], ["02-subsanacion-recibida.html", "Subsanación recibida", [generalRecipient]],
  ["03-observaciones.html", "Observaciones", [generalRecipient]], ["04-solicitud-aval.html", "Solicitud de aval", sponsorRecipients],
  ["05-reemplazo-aval.html", "Reemplazo de aval", sponsorRecipients], ["06-aval-aprobado.html", "Aval aprobado", sponsorRecipients],
  ["07-aval-rechazado.html", "Aval rechazado", sponsorRecipients], ["08-otp.html", "Código OTP", [generalRecipient]],
  ["09-notificacion-comite.html", "Notificación a comité", [generalRecipient]], ["10-pago-confirmado.html", "Pago confirmado", [generalRecipient]],
  ["11-activacion-cuenta.html", "Activación de cuenta", [generalRecipient]], ["12-recuperacion-password.html", "Recuperación de contraseña", [generalRecipient]],
] as const;

export async function sendEmailPreviews() {
  console.log("PREVIEW_RUNNER_STARTED");
  const smtpKeys = ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS"] as const;
  if (smtpKeys.some(key => !process.env[key])) throw new Error("Configuración SMTP local incompleta.");
  console.log("DOTENV_LOADED");
  console.log("SMTP_CONFIG_PRESENT");
  if (cases.some(([, , recipients]) => recipients.some(recipient => !allowedRecipients.has(recipient)))) throw new Error("Abortado: destinatario fuera de allow-list.");
  console.log("ALLOWLIST_VALIDATED");
  console.log({ EMAIL_COUNT: cases.length, MESSAGE_COUNT: 16, SMTP_HOST_PRESENT: true, SMTP_PORT_PRESENT: true, SMTP_USER_PRESENT: true, SMTP_PASS_PRESENT: true, REAL_DATABASE_DATA_USED: false, REAL_TOKENS_USED: false, REAL_PAYMENT_USED: false, REAL_APPLICATION_USED: false, CC_COUNT: 0, BCC_COUNT: 0 });
  await generateEmailPreviews();
  console.log("PREVIEWS_GENERATED");
  const sendOne = process.argv.find(argument => argument.startsWith("--send-one="))?.split("=")[1];
  if (!sendOne && !process.argv.includes("--send") && process.env.SEND_TEST_EMAIL_PREVIEWS !== "true") { console.log("READY_TO_SEND"); return []; }
  const mail = new MailService(); const output = join(process.cwd(), "tmp", "email-previews");
  const results: Array<{ index: number; to: string; sent: boolean }> = [];
  const sendCases = sendOne ? cases.filter((_, index) => String(index + 1).padStart(2, "0") === sendOne) : cases;
  if (sendOne && sendCases.length !== 1) throw new Error("--send-one inválido.");
  for (const [index, [file, label, recipients]] of cases.entries()) if (!sendOne || String(index + 1).padStart(2, "0") === sendOne) for (const to of recipients) {
    const prefix = `[${String(index + 1).padStart(2, "0")}]`;
    const startedAt = Date.now(); console.log(`${prefix} START ${file} → ${to}`);
    try { await mail.sendMail({ to, subject: `[TEST EMAIL ${String(index + 1).padStart(2, "0")}/12] ${label}`, html: readFileSync(join(output, file), "utf8") }); results.push({ index: index + 1, to, sent: true }); console.log(`${prefix} SENT ${file} → ${to}`); }
    catch (error) { results.push({ index: index + 1, to, sent: false }); console.log(`${prefix} FAILED ${file} → ${to}: ${error instanceof Error ? error.message : "unknown"}`); }
    finally { console.log(`${prefix} DURATION_MS = ${Date.now() - startedAt}`); }
  }
  console.log({ sent: results.filter(result => result.sent).length, failed: results.filter(result => !result.sent).length, results });
  return results;
}

if (process.argv[1]?.endsWith("send-email-previews.ts")) void sendEmailPreviews();
