import puppeteer from "puppeteer";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const BASE = "http://localhost:3000";
const EMAIL = "qa.tariffs.readonly@iimp.org.pe";
const PASSWORD = readFileSync("C:/Users/maxic/AppData/Local/Temp/opencode/qa-tariffs-readonly-password.txt", "utf8").trim();
const OUT = resolve("reports/sie-tariffs-01");
mkdirSync(OUT, { recursive: true });

const result = { steps: [], api: {}, buttons: {}, errors: [] };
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

  await page.goto(`${BASE}/intranet/eventos/cuotas?tab=tarifas`, { waitUntil: "networkidle2", timeout: 90000 });
  await waitText("Tarifas de cuotas", 90000);
  await waitText("2026", 60000);

  result.buttons = await page.evaluate(() => {
    const labels = [...document.querySelectorAll("button")].map((button) => button.textContent?.trim() ?? "");
    return {
      nueva: labels.some((label) => label === "Nueva tarifa"),
      importar: labels.some((label) => label === "Importar desde SIE"),
      conciliar: labels.some((label) => label === "Conciliar"),
      exportar: labels.some((label) => label === "Exportar"),
      tarifasTab: [...document.querySelectorAll("button,a")].some((item) => item.textContent?.trim() === "Tarifas"),
    };
  });

  const firstRow = await page.$("tbody tr");
  if (!firstRow) throw new Error("No hay filas de tarifas.");
  const menu = await firstRow.$('button[aria-label="Acciones"]');
  if (!menu) throw new Error("No se encontro el menu de acciones.");
  await menu.click();
  result.buttons.rowActions = await page.evaluate(() => {
    const menuItems = [...document.querySelectorAll('[role="menu"] button')].map((button) => button.textContent?.trim() ?? "");
    return { historial: menuItems.includes("Historial"), editar: menuItems.includes("Editar"), retirar: menuItems.includes("Retirar") };
  });
  await page.keyboard.press("Escape");

  result.api = await page.evaluate(async () => {
    const list = await fetch("/api/afiliaciones/quotas/tariffs?page=1&pageSize=10", { cache: "no-store" });
    const create = await fetch("/api/afiliaciones/quotas/tariffs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ year: 2032, activo: "150", colaborador: null, estudiante: "0", currency: "PEN" }),
    });
    const reconcile = await fetch("/api/afiliaciones/quotas/tariffs/reconciliation", { cache: "no-store" });
    const importPreview = await fetch("/api/afiliaciones/quotas/tariffs/import/preview", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    return { list: list.status, create: create.status, reconcile: reconcile.status, importPreview: importPreview.status };
  });

  const expected = { list: 200, create: 403, reconcile: 403, importPreview: 403 };
  if (JSON.stringify(result.api) !== JSON.stringify(expected)) {
    throw new Error(`Permisos API inesperados: ${JSON.stringify(result.api)}`);
  }
  if (result.buttons.nueva || result.buttons.importar || result.buttons.conciliar) {
    throw new Error(`Se mostraron acciones sin permiso: ${JSON.stringify(result.buttons)}`);
  }
  if (!result.buttons.exportar) throw new Error("No se mostro Exportar pese a tener export:quotas.");
  if (!result.buttons.rowActions.historial || result.buttons.rowActions.editar || result.buttons.rowActions.retirar) {
    throw new Error(`Acciones de fila inesperadas: ${JSON.stringify(result.buttons.rowActions)}`);
  }

  await page.screenshot({ path: join(OUT, "14-permisos-solo-lectura.png"), fullPage: true });
  result.steps.push({ screenshot: "14-permisos-solo-lectura.png" });
  result.ok = true;
} catch (error) {
  result.ok = false;
  result.blocker = error instanceof Error ? error.message : String(error);
  await page.screenshot({ path: join(OUT, "99-permisos-error.png"), fullPage: true }).catch(() => undefined);
} finally {
  writeFileSync(join(OUT, "permissions-results.json"), JSON.stringify(result, null, 2), "utf8");
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
process.exitCode = result.ok ? 0 : 1;
