/**
 * Generador TEMPORAL de evidencias de Session Niubiz (certificación).
 *
 * Ámbito: TEST_ONLY. No ejecuta ninguna llamada de red. Construye el request de
 * sesión desde el código real (`NiubizPaymentProvider.buildSessionRequest`) con
 * un comando de tipo "Invitado" y lo redacta (sin Authorization, ni datos
 * personales, ni datos de tarjeta). La respuesta NO se fabrica: se genera una
 * imagen de estado BLOQUEADO con las instrucciones para capturarla en Sandbox.
 *
 * Uso: npx tsx generate-session-evidence.ts
 */
import { writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer";
import { NiubizPaymentProvider } from "../../../../modules/afiliaciones/payments/Providers/NiubizPaymentProvider";
import type { NiubizTestConfig } from "../../../../modules/afiliaciones/payments/Config/PaymentConfig";
import { redactSessionValue } from "../../../../modules/afiliaciones/payments/Services/Niubiz/NiubizSessionDiagnostics";

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = __dirname;

const SESSION_URL = "https://apisandbox.vnforappstest.com/api.ecommerce/v2/ecommerce/token/session";

const config: NiubizTestConfig = {
  merchantId: "456879852",
  username: "test-user",
  password: "test-password",
  securityUrl: "https://apisandbox.vnforappstest.com/api.security/v1/security",
  sessionUrl: SESSION_URL,
  authorizationUrl: "https://apisandbox.vnforappstest.com/api.authorization/v3/authorization/ecommerce",
  checkoutUrl: "https://static-content-qas.vnforapps.com/env/sandbox/js/checkout.js",
  callbackUrl: "https://afiliaciones-qa.iimp.org.pe/api/payments/niubiz/callback",
  timeoutUrl: "https://afiliaciones-qa.iimp.org.pe/consulta",
  merchantName: "IIMP",
  formButtonColor: "#C5A059",
  authorizationDataMap: {
    urlAddress: "https://sandbox.example",
    serviceLocationCityName: "Lima",
    serviceLocationCountrySubdivisionCode: "LIM",
    serviceLocationCountryCode: "PE",
    serviceLocationPostalCode: "15024",
  },
};

const command = {
  paymentId: 77,
  applicationId: 42,
  billingData: {} as never,
  amount: 300,
  currency: "PEN" as const,
  customer: {
    email: "applicant@example.com",
    phone: "999999999",
    documentNumber: "12345678",
    clientIp: "203.0.113.1",
    address: {
      street: "Calle Los Canarios 155-157, La Molina",
      city: "Lima",
      state: "Lima",
      countryCode: "PE",
      postalCode: "15024",
    },
  },
};

const request = new NiubizPaymentProvider(config, "TEST").buildSessionRequest(
  command,
  "security-token",
);

const redactedRequest = {
  origin: "TEST_ONLY",
  note: "Construido desde NiubizPaymentProvider.buildSessionRequest (prueba unitaria); no es una sesión real contra Sandbox.",
  method: request.method,
  url: request.url,
  headers: redactSessionValue(request.headers),
  body: redactSessionValue(request.body),
};

async function renderPage(title: string, subtitle: string, bodyHtml: string, outFile: string) {
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  body { background:#0d1117; color:#e6edf3; font-family: -apple-system, Segoe UI, Roboto, sans-serif; padding:32px; margin:0; }
  h1 { font-size:20px; margin:0 0 4px; }
  h2 { font-size:14px; color:#58a6ff; margin:0 0 16px; font-weight:600; }
  .meta { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size:13px; color:#8b949e; margin-bottom:16px; }
  pre { background:#161b22; border:1px solid #30363d; border-radius:6px; padding:16px; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size:13px; line-height:1.5; overflow-x:auto; white-space:pre-wrap; }
  .badge { display:inline-block; padding:2px 8px; border-radius:999px; font-size:11px; font-weight:700; letter-spacing:.4px; }
  .badge.test { background:#1f6feb33; color:#58a6ff; border:1px solid #1f6feb; }
  .badge.blocked { background:#b6232433; color:#ff7b72; border:1px solid #b62324; }
  .badge.ok { background:#23863633; color:#3fb950; border:1px solid #238636; }
</style>
</head>
<body>
  <h1>${title}</h1>
  <h2>${subtitle}</h2>
  ${bodyHtml}
</body>
</html>`;

  const browser = await puppeteer.launch({
    headless: true,
    executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
    args: ["--no-sandbox", "--disable-gpu"],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1080, height: 900, deviceScaleFactor: 2 });
  await page.setContent(html, { waitUntil: "load" });
  await page.screenshot({ path: join(OUT, outFile), fullPage: true });
  await browser.close();
}

const requestBodyHtml = `<div class="meta">POST ${request.url}</div>
<pre>${JSON.stringify(redactedRequest, null, 2)}</pre>`;

const responseHtml = `<div class="meta"><span class="badge blocked">BLOQUEADO</span>&nbsp; Sin autorización para ejecutar una sesión real contra Sandbox.</div>
<div class="meta">Response real de Sandbox (esperado): <code>201</code> con <code>sessionKey</code> (se redacta).</div>
<pre>{
  "origin": "BLOCKED",
  "note": "No se fabrica una respuesta; requiere ejecutar una sesión real autorizada.",
  "httpStatus": 201,
  "body": {
    "sessionKey": "[REDACTED]"
  }
}</pre>
<h2>Para capturar manualmente (cuando esté autorizado):</h2>
<div class="meta">
1. Configurar QA: PAYMENT_ENVIRONMENT=TEST y NIUBIZ_TEST_SESSION_DIAGNOSTICS_ENABLED=true.<br>
2. Iniciar un pago real (Invitado) y abrir DevTools &rarr; Network &rarr; filtrar "token/session".<br>
3. Seleccionar la llamada POST a ${SESSION_URL}.<br>
4. En "Payload" copiar el request; en "Response" copiar el response.<br>
5. Redactar Authorization, sessionKey, MDD4, MDD32 y dataMap antes de adjuntar.<br>
6. Sustituir este archivo por la captura real.
</div>`;

async function main() {
  await writeFile(join(OUT, "03-session-request.json"), JSON.stringify(redactedRequest, null, 2) + "\n", "utf8");
  await renderPage(
    "NIUBIZ-CERT-SESSION-EVIDENCE-01 — Request API Session + MDDs + DataMap",
    '<span class="badge test">TEST_ONLY</span> Evidencia 03 — Request redactado (sin Authorization, MDD4/MDD32 ni datos personales)',
    requestBodyHtml,
    "03-session-request.png",
  );
  await renderPage(
    "NIUBIZ-CERT-SESSION-EVIDENCE-01 — Response API Session",
    '<span class="badge blocked">BLOCKED</span> Evidencia 04 — Respuesta auténtica de Sandbox pendiente de captura',
    responseHtml,
    "04-session-response.png",
  );
  console.log("Evidencias generadas en", OUT);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
