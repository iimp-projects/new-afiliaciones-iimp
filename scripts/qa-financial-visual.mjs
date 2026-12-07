import puppeteer from "puppeteer";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const BASE = "http://localhost:3000";
const OUT = resolve("reports/sie-quotas-financial-02");
mkdirSync(OUT, { recursive: true });

const admin = {
  email: "qa.financial.local@iimp.org.pe",
  password: readFileSync("C:/Users/maxic/AppData/Local/Temp/opencode/qa-financial-password.txt", "utf8").trim(),
};
const readonly = {
  email: "qa.financial.readonly@iimp.org.pe",
  password: readFileSync("C:/Users/maxic/AppData/Local/Temp/opencode/qa-financial-readonly-password.txt", "utf8").trim(),
};

const browser = await puppeteer.launch({ headless: "new", args: ["--no-sandbox", "--disable-setuid-sandbox"], defaultViewport: { width: 1440, height: 1100 } });
const result = { steps: [], errors: [] };

const waitText = async (page, text, timeout = 60000) => {
  await page.waitForFunction((value) => document.body.innerText.toLocaleLowerCase("es").includes(value.toLocaleLowerCase("es")), { timeout }, text);
};

async function login(page, account) {
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle2", timeout: 60000 });
  await page.waitForSelector("#email", { timeout: 30000 });
  await page.type("#email", account.email);
  await page.type("#contrasena", account.password);
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => !location.pathname.includes("/login"), { timeout: 60000 });
}

async function clickText(page, text) {
  const clicked = await page.evaluate((value) => {
    const target = [...document.querySelectorAll("button,a")].find((item) => item.textContent?.trim() === value && !item.disabled)
      ?? [...document.querySelectorAll("button,a")].find((item) => item.textContent?.trim().includes(value) && !item.disabled);
    if (!target) return false;
    target.click();
    return true;
  }, text);
  if (!clicked) throw new Error(`No se encontro el control: ${text}`);
}

async function closeDialog(page) {
  const closed = await page.evaluate(() => {
    const dialog = document.querySelector('section[role="dialog"]');
    if (!dialog) return false;
    const button = [...dialog.querySelectorAll("button")].find((item) => item.textContent?.trim() === "Cerrar");
    if (!button) return false;
    button.click();
    return true;
  });
  if (!closed) throw new Error("No se pudo cerrar el dialogo.");
}

async function adminChecks() {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  page.on("pageerror", (error) => result.errors.push(`admin pageerror: ${error.message}`));
  await login(page, admin);

  await page.goto(`${BASE}/intranet/eventos/cuotas?tab=conciliacion`, { waitUntil: "networkidle2", timeout: 90000 });
  await waitText(page, "Conciliación financiera", 90000);
  await waitText(page, "Enriquecidas v2", 60000);
  await page.screenshot({ path: join(OUT, "01-conciliacion-resumen.png"), fullPage: true });
  result.steps.push({ screenshot: "01-conciliacion-resumen.png" });

  await clickText(page, "Conciliar");
  await waitText(page, "Resultado de conciliación", 90000);
  await page.screenshot({ path: join(OUT, "02-conciliacion-resultado.png"), fullPage: true });
  result.steps.push({ screenshot: "02-conciliacion-resultado.png" });

  await clickText(page, "Preview backfill");
  await waitText(page, "Preview de backfill", 90000);
  await page.screenshot({ path: join(OUT, "03-backfill-preview.png"), fullPage: true });
  result.steps.push({ screenshot: "03-backfill-preview.png" });

  await page.goto(`${BASE}/intranet/eventos/cuotas?tab=historico&personId=5734`, { waitUntil: "networkidle2", timeout: 90000 });
  await waitText(page, "Histórico general de cuotas", 90000);
  await page.waitForSelector('button[aria-label="Detalle financiero"]', { timeout: 60000 });
  const wallet = await page.$('button[aria-label="Detalle financiero"]');
  await wallet.click();
  await waitText(page, "Detalle financiero de la cuota", 60000);
  await waitText(page, "Importe original", 30000);
  await waitText(page, "Saldo pendiente", 30000);
  await page.screenshot({ path: join(OUT, "04-detalle-financiero.png"), fullPage: true });
  result.steps.push({ screenshot: "04-detalle-financiero.png" });
  await closeDialog(page);

  await page.goto(`${BASE}/intranet/eventos/cuotas?tab=historico&currency=US%24`, { waitUntil: "networkidle2", timeout: 90000 });
  await waitText(page, "Histórico general de cuotas", 90000);
  await page.screenshot({ path: join(OUT, "05-filtro-moneda.png"), fullPage: true });
  result.steps.push({ screenshot: "05-filtro-moneda.png" });

  await context.close();
}

async function readonlyChecks() {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  page.on("pageerror", (error) => result.errors.push(`readonly pageerror: ${error.message}`));
  await login(page, readonly);
  await page.goto(`${BASE}/intranet/eventos/cuotas?tab=conciliacion`, { waitUntil: "networkidle2", timeout: 90000 });
  await waitText(page, "Conciliación financiera", 90000);
  const buttons = await page.evaluate(() => [...document.querySelectorAll("button")].map((button) => button.textContent?.trim() ?? ""));
  result.readonlyButtons = {
    conciliar: buttons.some((label) => label === "Conciliar"),
    preview: buttons.some((label) => label === "Preview backfill"),
    execute: buttons.some((label) => label === "Ejecutar backfill"),
  };
  if (!result.readonlyButtons.conciliar || !result.readonlyButtons.preview || result.readonlyButtons.execute) {
    throw new Error(`Permisos read-only inesperados: ${JSON.stringify(result.readonlyButtons)}`);
  }
  await page.screenshot({ path: join(OUT, "06-permisos-readonly.png"), fullPage: true });
  result.steps.push({ screenshot: "06-permisos-readonly.png" });
  await context.close();
}

try {
  await adminChecks();
  await readonlyChecks();
  result.ok = true;
} catch (error) {
  result.ok = false;
  result.blocker = error instanceof Error ? error.message : String(error);
} finally {
  writeFileSync(join(OUT, "visual-results.json"), JSON.stringify(result, null, 2), "utf8");
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
process.exitCode = result.ok ? 0 : 1;
