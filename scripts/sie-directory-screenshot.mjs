import puppeteer from "puppeteer";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<script src="https://cdn.tailwindcss.com"></script>
<style>body { font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background:#f8fafc; }</style>
</head>
<body class="p-6">
<div class="mx-auto max-w-6xl">
  <!-- Header -->
  <div class="flex flex-col rounded-2xl border border-slate-200 bg-white shadow-sm">
    <div class="flex flex-col gap-4 border-b border-slate-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <div class="flex items-center gap-2">
          <span class="flex h-7 w-7 items-center justify-center rounded-lg bg-[#C5A059]/10 text-[#9A6A1F]">👥</span>
          <h1 class="text-xl font-semibold tracking-tight text-slate-800 sm:text-2xl">Directorio de Asociados</h1>
        </div>
        <p class="mt-1.5 text-xs font-medium text-slate-500 sm:text-sm">Personas con membresía institucional y proceso de afiliación completado.</p>
      </div>
      <div class="flex flex-wrap items-center justify-end gap-2">
        <button class="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 text-xs font-bold text-emerald-700 shadow-sm">Exportar padrón</button>
        <button class="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-4 text-xs font-bold text-sky-700 shadow-sm">Descargar todo</button>
      </div>
    </div>

    <!-- Filtros -->
    <div class="flex flex-col gap-4 px-5 py-4 xl:flex-row">
      <div class="relative w-full min-w-[200px] flex-1 xl:max-w-lg">
        <input type="text" placeholder="Documento, nombre, correo o código" class="h-11 w-full rounded-xl border border-slate-200 bg-slate-50 pl-12 pr-10 text-sm font-medium placeholder:text-slate-400 focus:border-[#C5A059] focus:outline-none focus:ring-1 focus:ring-[#C5A059]" />
        <span class="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400">🔍</span>
      </div>
      <div class="flex w-full flex-wrap items-center gap-3 xl:w-auto">
        <div class="relative min-w-[190px]"><button class="flex h-11 w-full items-center justify-between rounded-xl border border-slate-200 bg-white pl-4 pr-10 text-sm font-medium text-slate-700">Membresía · Todos los tipos <span class="absolute right-3.5 text-slate-400">▾</span></button></div>
        <div class="relative min-w-[160px]"><button class="flex h-11 w-full items-center justify-between rounded-xl border border-slate-200 bg-white pl-4 pr-10 text-sm font-medium text-slate-700">Estado · Todos <span class="absolute right-3.5 text-slate-400">▾</span></button></div>
        <button class="ml-auto flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 text-sm font-bold text-slate-600 lg:ml-0">Avanzados</button>
      </div>
    </div>

    <!-- Barra de resultados -->
    <div class="flex h-[46px] flex-row items-center justify-between rounded-b-2xl border-t border-slate-100 bg-slate-50/50 px-6 py-2.5">
      <span class="flex items-center gap-2 text-xs font-medium text-slate-500">
        <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-[#C5A059]"></span>
        12,321 asociados registrados
      </span>
      <div class="flex items-center gap-1.5 sm:gap-2">
        <span class="hidden items-center gap-1 text-[10px] font-medium uppercase tracking-widest text-slate-400 sm:flex">Ordenar:</span>
        <button class="flex items-center gap-2 rounded-xl text-sm font-bold text-slate-700">Más recientes ▾</button>
      </div>
    </div>
  </div>

  <!-- Cards -->
  <div class="mt-5 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
    <div class="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
      <div class="h-10 w-10 rounded-full bg-[#172a45]/10"></div>
      <p class="mt-3 text-sm font-bold text-slate-800">Juan Carlos Pérez Gómez</p>
      <p class="text-xs text-slate-500">DNI · 07123456</p>
      <p class="mt-2 inline-flex rounded-full bg-[#C5A059]/10 px-2 py-0.5 text-[10px] font-bold text-[#9A6A1F]">Asociado Activo</p>
    </div>
    <div class="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
      <div class="h-10 w-10 rounded-full bg-[#172a45]/10"></div>
      <p class="mt-3 text-sm font-bold text-slate-800">María Fernanda Quispe</p>
      <p class="text-xs text-slate-500">CE · 000123456</p>
      <p class="mt-2 inline-flex rounded-full bg-[#C5A059]/10 px-2 py-0.5 text-[10px] font-bold text-[#9A6A1F]">Asociado Estudiante</p>
    </div>
  </div>
</div>
</body>
</html>`;

const outDir = join(process.cwd(), "reports", "sie-directory-institutional-metrics-01");
mkdirSync(outDir, { recursive: true });
const htmlPath = join(outDir, "directorio-preview.html");
const pngPath = join(outDir, "directorio-result.png");
writeFileSync(htmlPath, html, "utf8");

const browser = await puppeteer.launch({ headless: "new", args: ["--no-sandbox"] });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1200, height: 760, deviceScaleFactor: 2 });
  await page.goto(`file://${htmlPath.replace(/\\/g, "/")}`, { waitUntil: "load", timeout: 30000 });
  await new Promise((r) => setTimeout(r, 2500));
  await page.screenshot({ path: pngPath, fullPage: false });
  console.log("SCREENSHOT_SAVED", pngPath);
} finally {
  await browser.close();
}
