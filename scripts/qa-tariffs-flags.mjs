import puppeteer from "puppeteer";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const mode = process.argv[2];
if (mode !== "enabled-off" && mode !== "write-off") {
  console.error("Modo requerido: enabled-off | write-off");
  process.exit(2);
}
const BASE = "http://localhost:3000";
const EMAIL = "qa.tariffs.local@iimp.org.pe";
const PASSWORD = readFileSync("C:/Users/maxic/AppData/Local/Temp/opencode/qa-tariffs-password.txt", "utf8").trim();
const OUT = resolve("reports/sie-tariffs-01");
mkdirSync(OUT, { recursive: true });

const result = { mode, steps: [], api: {}, buttons: {}, errors: [] };
const browser = await puppeteer.launch({ headless: "new", args: ["--no-sandbox", "--disable-setuid-sandbox"], defaultViewport: { width: 1440, height: 1100 } });
const page = await browser.newPage();
page.on("pageerror", (error) => result.errors.push(error.message));

const waitText = async (text, timeout = 60000) => {
  await page.waitForFunction((value) => document.body.innerText.toLocaleLowerCase("es").includes(value.toLocaleLowerCase("es")), { timeout }, text);
};

try {
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle2", timeout: 60000 });
  await page.waitForSelector("#email", { timeout: 30000 });
  await page.type("#email", EMAIL);
  await page.type("#contrasena", PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => !location.pathname.includes("/login"), { timeout: 60000 });

  if (mode === "enabled-off") {
    await page.goto(`${BASE}/intranet/eventos/cuotas?tab=tarifas`, { waitUntil: "networkidle2", timeout: 90000 });
    await waitText("Resumen general", 90000);
    const hasTariffs = await page.evaluate(() => document.body.innerText.includes("Tarifas de cuotas"));
    if (hasTariffs) throw new Error("La pestana Tarifas se mostro con QUOTA_TARIFFS_ENABLED=false.");
    result.api = await page.evaluate(async () => {
      const response = await fetch("/api/afiliaciones/quotas/tariffs?page=1&pageSize=10", { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      return { list: response.status, code: body.code ?? null };
    });
    if (result.api.list !== 503 || result.api.code !== "FEATURE_DISABLED") {
      throw new Error(`API inesperada con flag off: ${JSON.stringify(result.api)}`);
    }
    await page.screenshot({ path: join(OUT, "15-flag-enabled-off.png"), fullPage: true });
    result.steps.push({ screenshot: "15-flag-enabled-off.png" });
  } else {
    await page.goto(`${BASE}/intranet/eventos/cuotas?tab=tarifas`, { waitUntil: "networkidle2", timeout: 90000 });
    await waitText("Tarifas de cuotas", 90000);
    await waitText("Modo solo lectura", 60000);
    result.buttons = await page.evaluate(() => {
      const labels = [...document.querySelectorAll("button")].map((button) => button.textContent?.trim() ?? "");
      return {
        nueva: labels.some((label) => label === "Nueva tarifa"),
        importar: labels.some((label) => label === "Importar desde SIE"),
        conciliar: labels.some((label) => label === "Conciliar"),
        exportar: labels.some((label) => label === "Exportar"),
      };
    });
    const firstRow = await page.$("tbody tr");
    const menu = firstRow ? await firstRow.$('button[aria-label="Acciones"]') : null;
    if (!menu) throw new Error("No se encontro el menu de acciones.");
    await menu.click();
    result.buttons.rowActions = await page.evaluate(() => {
      const items = [...document.querySelectorAll('[role="menu"] button')].map((button) => button.textContent?.trim() ?? "");
      return { historial: items.includes("Historial"), editar: items.includes("Editar"), retirar: items.includes("Retirar") };
    });
    await page.keyboard.press("Escape");

    result.api = await page.evaluate(async () => {
      const list = await fetch("/api/afiliaciones/quotas/tariffs?page=1&pageSize=10", { cache: "no-store" });
      const create = await fetch("/api/afiliaciones/quotas/tariffs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ year: 2032, activo: "150", colaborador: null, estudiante: "0", currency: "PEN" }),
      });
      const createBody = await create.json().catch(() => ({}));
      const preview = await fetch("/api/afiliaciones/quotas/tariffs/import/preview", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      const execute = await fetch("/api/afiliaciones/quotas/tariffs/import/execute", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirm: true }) });
      const executeBody = await execute.json().catch(() => ({}));
      return { list: list.status, create: create.status, createCode: createBody.code ?? null, preview: preview.status, execute: execute.status, executeCode: executeBody.code ?? null };
    });

    if (result.api.list !== 200) throw new Error(`GET tarifas inesperado: ${result.api.list}`);
    if (result.api.create !== 503 || result.api.createCode !== "WRITE_DISABLED") throw new Error(`POST create inesperado: ${JSON.stringify(result.api)}`);
    if (result.api.preview !== 200) throw new Error(`Preview de importacion inesperado: ${result.api.preview}`);
    if (result.api.execute !== 503 || result.api.executeCode !== "WRITE_DISABLED") throw new Error(`Execute de importacion inesperado: ${JSON.stringify(result.api)}`);
    if (result.buttons.nueva || result.buttons.rowActions.editar || result.buttons.rowActions.retirar) {
      throw new Error(`Se mostraron acciones de escritura con write off: ${JSON.stringify(result.buttons)}`);
    }
    if (!result.buttons.importar || !result.buttons.conciliar || !result.buttons.exportar) {
      throw new Error(`Faltan acciones de lectura: ${JSON.stringify(result.buttons)}`);
    }
    await page.screenshot({ path: join(OUT, "16-flag-write-off.png"), fullPage: true });
    result.steps.push({ screenshot: "16-flag-write-off.png" });
  }

  result.ok = true;
} catch (error) {
  result.ok = false;
  result.blocker = error instanceof Error ? error.message : String(error);
  await page.screenshot({ path: join(OUT, `99-flags-${mode}.png`), fullPage: true }).catch(() => undefined);
} finally {
  writeFileSync(join(OUT, `flags-results-${mode}.json`), JSON.stringify(result, null, 2), "utf8");
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
process.exitCode = result.ok ? 0 : 1;
