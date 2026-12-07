import puppeteer from "puppeteer";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const BASE = "http://localhost:3000";
const EMAIL = "qa.tariffs.local@iimp.org.pe";
const PASSWORD = readFileSync("C:/Users/maxic/AppData/Local/Temp/opencode/qa-tariffs-password.txt", "utf8").trim();
const OUT = resolve("reports/sie-tariffs-01");
const DOWNLOADS = resolve(OUT, "downloads");
const TEST_YEAR = 2031;

mkdirSync(OUT, { recursive: true });
mkdirSync(DOWNLOADS, { recursive: true });

const result = { steps: [], errors: [], export: null, testYear: TEST_YEAR };
const browser = await puppeteer.launch({
  headless: "new",
  args: ["--no-sandbox", "--disable-setuid-sandbox", "--window-size=1440,1100"],
  defaultViewport: { width: 1440, height: 1100 },
});
const page = await browser.newPage();
page.on("pageerror", (error) => result.errors.push(`pageerror: ${error.message}`));
page.on("console", (message) => {
  if (message.type() === "error") result.errors.push(`console: ${message.text()}`);
});

const shot = async (name) => {
  await page.screenshot({ path: join(OUT, name), fullPage: true });
  result.steps.push({ screenshot: name });
};
const waitText = async (text, timeout = 45000) => {
  await page.waitForFunction((value) => document.body.innerText.toLocaleLowerCase("es").includes(value.toLocaleLowerCase("es")), { timeout }, text);
};
const clickText = async (text) => {
  const clicked = await page.evaluate((value) => {
    const elements = [...document.querySelectorAll("button,a")];
    const exact = elements.find((element) => element.textContent?.trim() === value && !element.disabled);
    const partial = elements.find((element) => element.textContent?.trim().includes(value) && !element.disabled);
    const target = exact ?? partial;
    if (!target) return false;
    target.click();
    return true;
  }, text);
  if (!clicked) throw new Error(`No se encontro el control: ${text}`);
};
const fill = async (handle, value) => {
  await handle.evaluate((element, next) => {
    const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (!setter) throw new Error("No se pudo asignar el valor del campo.");
    setter.call(element, String(next));
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
};
const rowHandle = async (year) => {
  return page.evaluateHandle((value) => [...document.querySelectorAll("tr")].find((row) => row.textContent?.includes(String(value))), year);
};
const waitForRow = async (year, timeout = 45000) => {
  await page.waitForFunction((value) => [...document.querySelectorAll("tr")].some((row) => row.textContent?.includes(String(value))), { timeout }, year);
};
const clickTariffExport = async () => {
  const clicked = await page.evaluate(() => {
    const heading = [...document.querySelectorAll("h1")].find((item) => item.textContent?.includes("Tarifas de cuotas"));
    const section = heading?.closest("section");
    const button = section ? [...section.querySelectorAll("button")].find((item) => item.textContent?.trim() === "Exportar") : null;
    if (!button) return false;
    button.click();
    return true;
  });
  if (!clicked) throw new Error("No se encontro el boton Exportar de Tarifas.");
};
const closeDialog = async () => {
  const closed = await page.evaluate(() => {
    const dialog = document.querySelector('section[role="dialog"]');
    if (!dialog) return false;
    const button = [...dialog.querySelectorAll("button")].find((item) => item.textContent?.trim() === "Cerrar" || item.textContent?.trim() === "Cancelar");
    if (!button) return false;
    button.click();
    return true;
  });
  if (!closed) throw new Error("No se pudo cerrar el dialogo.");
};
const openRowAction = async (year, action) => {
  const row = await rowHandle(year);
  const element = row.asElement();
  if (!element) throw new Error(`No se encontro la fila ${year}.`);
  const menu = await element.$('button[aria-label="Acciones"]');
  if (!menu) throw new Error(`No se encontro el menu de acciones de ${year}.`);
  await menu.click();
  await clickText(action);
};

try {
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle2", timeout: 60000 });
  await page.waitForSelector("#email", { timeout: 30000 });
  await page.type("#email", EMAIL);
  await page.type("#contrasena", PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => !location.pathname.includes("/login"), { timeout: 60000 });
  result.steps.push({ login: "ok", path: new URL(page.url()).pathname });

  await page.goto(`${BASE}/intranet/eventos/cuotas?tab=tarifas`, { waitUntil: "networkidle2", timeout: 90000 });
  await waitText("Tarifas de cuotas", 90000);
  await waitText("2026", 60000);
  const listText = await page.evaluate(() => document.body.innerText);
  if (!listText.includes("150.00")) throw new Error("El listado no muestra la tarifa Activo 150.00.");
  result.steps.push({ listing: "ok", has2026: listText.includes("2026"), has150: listText.includes("150.00") });
  await shot("01-tarifas-listado.png");

  const search = await page.$('input[placeholder="Buscar año o categoría..."]');
  if (!search) throw new Error("No se encontro el buscador de tarifas.");
  await fill(search, "2020");
  await new Promise((resolve) => setTimeout(resolve, 300));
  await clickText("Aplicar");
  await waitText("1 año", 30000);
  await shot("02-filtro.png");
  result.steps.push({ filter: "2020 ok" });
  await page.click('button[aria-label="Limpiar búsqueda"]');
  await new Promise((resolve) => setTimeout(resolve, 300));
  await clickText("Aplicar");
  await waitText("29 años", 30000);

  await page.evaluate(() => {
    const button = [...document.querySelectorAll("button")].find((item) => item.textContent?.trim() === "2" && !item.disabled);
    button?.click();
  });
  await waitText("Página 2", 30000);
  await shot("03-paginacion.png");
  await clickText("Inicio");
  await waitText("Página 1", 30000);
  result.steps.push({ pagination: "ok" });

  await clickText("Nueva tarifa");
  await waitText("Nueva tarifa anual", 30000);
  await shot("04-formulario.png");
  const inputs = await page.$$('section[role="dialog"] input');
  await fill(inputs[0], TEST_YEAR);
  await fill(inputs[1], "0");
  await fill(inputs[2], "75");
  await fill(inputs[3], "0");
  const reason = await page.$('section[role="dialog"] textarea');
  if (reason) await fill(reason, "Validacion QA");
  await new Promise((resolve) => setTimeout(resolve, 300));
  await clickText("Crear tarifa");
  await waitText("debe ser mayor que cero", 15000);
  await shot("05-validacion-formulario.png");
  result.steps.push({ formValidation: "activo 0 bloqueado" });

  await fill(inputs[1], "150");
  await new Promise((resolve) => setTimeout(resolve, 300));
  await clickText("Crear tarifa");
  await waitForRow(TEST_YEAR);
  await page.waitForFunction(() => !document.querySelector('section[role="dialog"]'), { timeout: 30000 }).catch(() => undefined);
  await shot("06-tarifa-creada.png");
  result.steps.push({ create: `Tarifa ${TEST_YEAR} creada` });

  await waitForRow(TEST_YEAR);
  await openRowAction(TEST_YEAR, "Editar");
  await waitText(`Editar tarifa ${TEST_YEAR}`, 30000);
  const editInputs = await page.$$('section[role="dialog"] input');
  await fill(editInputs[1], "160");
  const editReason = await page.$('section[role="dialog"] textarea');
  if (editReason) await fill(editReason, "Ajuste QA");
  await new Promise((resolve) => setTimeout(resolve, 300));
  await clickText("Guardar cambios");
  await waitText("160.00", 45000);
  await page.waitForFunction(() => !document.querySelector('section[role="dialog"]'), { timeout: 30000 }).catch(() => undefined);
  await waitForRow(TEST_YEAR);
  await shot("07-tarifa-editada.png");
  result.steps.push({ edit: `Tarifa ${TEST_YEAR} actualizada a 160.00` });

  await waitForRow(TEST_YEAR);
  await openRowAction(TEST_YEAR, "Historial");
  await waitText(`Historial de tarifas ${TEST_YEAR}`, 30000);
  await waitText("150", 30000);
  await waitText("160", 30000);
  await shot("08-historial.png");
  await closeDialog();
  result.steps.push({ history: "ok" });

  await waitForRow(TEST_YEAR);
  await openRowAction(TEST_YEAR, "Retirar");
  await waitText(`Retirar tarifa ${TEST_YEAR}`, 30000);
  const retireReason = await page.$('section[role="dialog"] textarea');
  if (retireReason) await fill(retireReason, "Retiro QA");
  await new Promise((resolve) => setTimeout(resolve, 300));
  await clickText("Retirar tarifa");
  await waitText("Retirada", 45000);
  await page.waitForFunction(() => !document.querySelector('section[role="dialog"]'), { timeout: 30000 }).catch(() => undefined);
  await waitForRow(TEST_YEAR);
  await shot("09-tarifa-retirada.png");
  result.steps.push({ retire: `Tarifa ${TEST_YEAR} retirada` });

  await clickText("Importar desde SIE");
  await waitText("Importar tarifas desde ABTSO10", 60000);
  await waitText("Configuraciones", 60000);
  await shot("10-import-preview.png");
  await clickText("Confirmar importación");
  await page.waitForFunction(() => {
    const dialog = document.querySelector('section[role="dialog"]');
    if (!dialog) return false;
    const text = dialog.innerText.toLocaleLowerCase("es");
    return text.includes("importación completada") || text.includes("importación parcial");
  }, { timeout: 90000 });
  await shot("11-import-ejecutada.png");
  await closeDialog();
  result.steps.push({ import: "preview y ejecucion ok" });

  await clickText("Conciliar");
  await waitText("Conciliación de tarifas", 60000);
  await waitText("Sin explicar", 60000);
  await shot("12-conciliacion.png");
  await closeDialog();
  result.steps.push({ reconciliation: "ok" });

  const client = await page.createCDPSession();
  await client.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: DOWNLOADS });
  const browserClient = await browser.target().createCDPSession();
  await browserClient.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: DOWNLOADS, eventsEnabled: true }).catch(() => undefined);
  await clickTariffExport();
  let files = [];
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
    files = existsSync(DOWNLOADS) ? readdirSync(DOWNLOADS).filter((file) => file.endsWith(".csv")) : [];
    if (files.length > 0) break;
  }
  if (files.length === 0) throw new Error("No se descargo el CSV de tarifas.");
  const csv = readFileSync(join(DOWNLOADS, files[files.length - 1]), "utf8");
  if (!csv.includes(String(TEST_YEAR)) || !csv.includes("2026")) throw new Error("El CSV no contiene los años esperados.");
  result.export = { file: files[files.length - 1], containsTestYear: true, contains2026: true };
  await shot("13-exportacion.png");
  result.steps.push({ export: "ok" });

  result.ok = true;
} catch (error) {
  result.ok = false;
  result.blocker = error instanceof Error ? error.message : String(error);
  await shot("99-error.png").catch(() => undefined);
} finally {
  writeFileSync(join(OUT, "visual-results.json"), JSON.stringify(result, null, 2), "utf8");
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
process.exitCode = result.ok ? 0 : 1;
