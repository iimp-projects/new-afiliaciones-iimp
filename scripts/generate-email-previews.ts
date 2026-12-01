import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

process.env.NEXT_PUBLIC_APP_URL = "https://preview.example.invalid";

export async function generateEmailPreviews() {
  const { emailLayout } = await import("../modules/shared/Email/EmailLayout");
  const { emailCta, emailInfoBox } = await import("../modules/shared/Email/EmailComponents");
  const name = "Juan Pérez";
  const status = "https://preview.example.invalid/consulta";
  const content = (text: string, cta?: [string, string]) => `<p>Hola, <strong>${name}</strong>:</p><p>${text}</p>${cta ? emailCta(...cta) : ""}`;
  const pages: Array<[string, string]> = [
    ["01-confirmacion-solicitud.html", emailLayout({ title: "Confirmación de Solicitud", summary: "Tu solicitud fue registrada correctamente.", variant: "success", content: content("Puede consultar el estado de su solicitud.", ["Consultar Estado de Solicitud", status]) })],
    ["02-subsanacion-recibida.html", emailLayout({ title: "Subsanación de Solicitud Recibida", summary: "La documentación fue recibida.", variant: "info", content: content("Tu expediente volvió a evaluación.", ["Consultar Estado de Solicitud", status]) })],
    ["03-observaciones.html", emailLayout({ title: "Tu solicitud requiere atención", summary: "Se registraron observaciones.", variant: "warning", content: content(emailInfoBox("Documento de demostración pendiente de actualizar.", "warning"), ["Subsanar Observaciones", status]) })],
    ["04-solicitud-aval.html", emailLayout({ title: "Solicitud de Respaldo Institucional", summary: "Se requiere tu revisión como aval.", variant: "info", content: content(emailInfoBox("Postulante a Asociado Activo: <strong>Juan Pérez</strong>", "info"), ["Revisar y Validar Postulación", "https://preview.example.invalid/revisar?token=preview-token"]) })],
    ["05-reemplazo-aval.html", emailLayout({ title: "Actualización de Aval Registrada", summary: "Tu nuevo aval fue registrado.", variant: "info", content: content(emailInfoBox("Nuevo aval: <strong>Ana Demo</strong>", "info")) })],
    ["06-aval-aprobado.html", emailLayout({ title: "Estado de Aprobación de Aval", summary: "Tu aval aprobó tu solicitud.", variant: "success", content: content(emailInfoBox("APROBADO", "success")) })],
    ["07-aval-rechazado.html", emailLayout({ title: "Estado de Aprobación de Aval", summary: "Tu aval rechazó tu solicitud.", variant: "warning", content: content(emailInfoBox("RECHAZADO", "warning"), ["Actualizar Aval", status]) })],
    ["08-otp.html", emailLayout({ title: "Código de Verificación", summary: "Código personal e intransferible.", variant: "neutral", content: content(emailInfoBox('<div style="text-align:center;font-size:36px;font-weight:bold;letter-spacing:6px;">123456</div>', "neutral")) })],
    ["09-notificacion-comite.html", emailLayout({ title: "Expediente Listo para Evaluación", summary: "Notificación para Comité Evaluador.", variant: "info", content: content(emailInfoBox("Expediente DEMO-001 listo para revisión.", "info")) })],
    ["10-pago-confirmado.html", emailLayout({ title: "Pago confirmado", summary: "Tu pago fue procesado correctamente.", variant: "success", content: content(emailInfoBox("Inscripción: S/ 150.00<br>Cuota anual: S/ 150.00<br><strong>Total pagado: S/ 300.00</strong>", "success")) })],
    ["11-activacion-cuenta.html", emailLayout({ title: "¡Bienvenido(a) al IIMP!", summary: "Activa tu cuenta.", variant: "success", content: content("Tu usuario es juan.perez@example.com.", ["ACTIVAR MI CUENTA", "https://preview.example.invalid/activar-cuenta?token=preview-token"]) })],
    ["12-recuperacion-password.html", emailLayout({ title: "Recuperación de acceso", summary: "Restablece tu contraseña.", variant: "neutral", content: content("Código de seguridad: <strong>123456</strong>", ["RESTABLECER CONTRASEÑA", "https://preview.example.invalid/reset-password?email=juan.perez%40example.com"]) })],
  ];
  const output = join(process.cwd(), "tmp", "email-previews"); mkdirSync(output, { recursive: true });
  for (const [file, html] of pages) writeFileSync(join(output, file), html, "utf8");
}

if (process.argv[1]?.endsWith("generate-email-previews.ts")) void generateEmailPreviews();
