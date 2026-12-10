import "dotenv/config";
import { existsSync, mkdirSync, createReadStream, writeFileSync, appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { QuotaIdentityResolver, sha256 } from "@/modules/afiliaciones/quotas/Services/QuotaIdentityResolver";

/**
 * SIE-QUOTAS-BULK-MIGRATION-V2 — FASE 03/04/05
 * Motor de identidad + normalizacion + PREVIEW (solo lectura, sin escrituras).
 * Lee el staging extraido y la base LOCAL; emite manifiesto categorizado y plan.
 */

const argv = process.argv.slice(2);
const getArg = (k: string, d: string) => { const h = argv.find((a) => a.startsWith(`--${k}=`)); return h ? h.slice(k.length + 3) : d; };
const OUT = getArg("out", join(process.cwd(), ".tmp", "sie-quotas-bulk-v2"));
const TYPES = new Set(getArg("types", "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean));
const STAGING = join(OUT, "staging.jsonl");
const CLASSIFY = join(OUT, "classification.jsonl");
const PLAN = join(OUT, "apply-plan.jsonl");
const SUMMARY = join(OUT, "preview-summary.json");
const AGG = join(OUT, "source-aggregates.json");
const resolver = new QuotaIdentityResolver();
const prisma = new PrismaClient();

type Row = {
  id: number; person_id: number | null; institutional_code: string | null; source_key: string;
  source_payload_hash: string; concept: string; quota_number: number | null; year: number; currency: string;
  amount: string; accounting_status: string; membership_type: string; paid_at: string | null;
  period_start: string | null; period_end: string | null; receipt_serie: string | null; receipt_number: string | null;
  org_code: string | null; soc_cod: string | null; soc_pag_ite: number | null; quota_type: string | null;
  original_amount: string | null; original_currency: string | null; currency_normalized: string | null;
  paid_amount: string | null; balance_amount: string | null; financial_status: string | null;
  document_type_code: string | null; document_date: string | null; contract_version: string | null;
  voucher_number: number | null; voucher_request_id: number | null;
};

const money = (v: unknown): string | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  const scaled = Math.round(n * 10000);
  if (Math.abs(n * 10000 - scaled) > 1e-6) return null;
  return (scaled / 10000).toFixed(4);
};
const two = (v: string | null): string => (v == null ? "0.00" : Number(v).toFixed(2));
const day = (v: unknown): string | null => {
  if (typeof v !== "string" || !v.trim()) return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? v.trim() : null;
};
const normCurrency = (v: unknown): "PEN" | "USD" | null => {
  if (typeof v !== "string") return null;
  const u = v.trim().toUpperCase();
  if (u === "PEN" || u === "S/." || u === "S/") return "PEN";
  if (u === "USD" || u === "US$") return "USD";
  return null;
};
const v1Currency = (original: string | null, normalized: "PEN" | "USD" | null): string =>
  normalized === "USD" ? "US$" : normalized === "PEN" ? "S/" : (original && original.toUpperCase().includes("US$") ? "US$" : "S/");
const accounting = (v: unknown): "FACTURADO" | "EN_VOUCHER" | "PENDIENTE" => {
  const u = typeof v === "string" ? v.trim().toUpperCase() : "";
  if (u === "FACTURADO") return "FACTURADO";
  if (u === "EN_VOUCHER" || u === "ENVOUCHER" || u === "EN VOUCHER") return "EN_VOUCHER";
  return "PENDIENTE";
};
const finState = (v: unknown): string => {
  const u = typeof v === "string" ? v.trim().toUpperCase() : "";
  return ["PAGADA", "PARCIAL", "PENDIENTE", "EXONERADA", "ANULADA", "DESCONOCIDA"].includes(u) ? u : "DESCONOCIDA";
};
const membership = (v: unknown): string => {
  switch (typeof v === "string" ? v.trim() : "") {
    case "A": return "ACTIVE"; case "E": return "STUDENT"; case "V": return "Vitalicio";
    case "H": return "Honorario"; case "F": return "Fallecido"; case "R": return "Renunciante";
    case "X": return "Separado"; case "U": return "Anulado"; case "T": return "Adherente";
    default: return typeof v === "string" && v.trim() ? v.trim() : "UNKNOWN";
  }
};

type SourceRecord = any;

function canonical(r: SourceRecord) {
  const org = String(r.orgCod ?? "").trim();
  const socCod = String(r.socCod ?? "").trim();
  const socPagIte = Number(r.socPagIte);
  const tipo = typeof r.tipoLineaOriginal === "string" ? r.tipoLineaOriginal.trim().toUpperCase() : "";
  const concept = tipo === "C" ? "CUOTA" : "INSCRIPCION";
  const quotaNumber = concept === "CUOTA" ? (Number.isSafeInteger(r.numeroCuotaFuncional) ? r.numeroCuotaFuncional : null) : null;
  const anio = Number(r.anio);
  const originalAmount = money(r.importeOriginal);
  const paidAmount = money(r.importeAbonado);
  const balanceAmount = money(r.saldoPendiente);
  const currencyNormalized = normCurrency(r.monedaNormalizada);
  const originalCurrency = typeof r.monedaOriginal === "string" ? r.monedaOriginal : null;
  return {
    org, socCod, socPagIte, tipo, concept, quotaNumber, anio,
    originalAmount, paidAmount, balanceAmount, originalCurrency, currencyNormalized,
    currency: v1Currency(originalCurrency, currencyNormalized),
    amount: two(originalAmount), accountingStatus: accounting(r.estadoContable),
    financialStatus: finState(r.estadoFinanciero), membershipType: membership(r.estadoAsociado),
    paidAt: day(r.fechaPago), periodStart: day(r.periodoInicio), periodEnd: day(r.periodoFin),
    documentTypeCode: typeof r.documentoTipo === "string" && r.documentoTipo.trim() ? r.documentoTipo.trim() : null,
    documentSerie: typeof r.documentoSerie === "string" && r.documentoSerie.trim() ? r.documentoSerie.trim() : null,
    documentNumber: typeof r.documentoNumero === "string" && r.documentoNumero.trim() ? r.documentoNumero.trim() : null,
    documentDate: day(r.documentoFecha), legacyKey: `SIE|${org}|${socCod}|${socPagIte}`,
    payloadHash: sha256(JSON.stringify(r)),
  };
}

function differences(local: Row, s: ReturnType<typeof canonical>): string[] {
  const d: string[] = [];
  const pending = local.contract_version !== "v2" || local.org_code == null || local.soc_cod == null || local.soc_pag_ite == null;
  if (pending) d.push("FINANCIAL_DATA_PENDING");
  if (s.originalAmount != null && (local.original_amount == null || Number(local.original_amount) !== Number(s.originalAmount))) d.push("AMOUNT_MISMATCH");
  if (s.paidAmount != null && (local.paid_amount == null || Number(local.paid_amount) !== Number(s.paidAmount))) d.push("PAID_AMOUNT_MISMATCH");
  if (s.balanceAmount != null && (local.balance_amount == null || Number(local.balance_amount) !== Number(s.balanceAmount))) d.push("BALANCE_MISMATCH");
  if (s.originalCurrency != null && (local.original_currency ?? null) !== s.originalCurrency) d.push("CURRENCY_MISMATCH");
  if (s.currencyNormalized != null && (local.currency_normalized ?? null) !== s.currencyNormalized) d.push("CURRENCY_MISMATCH");
  if (s.financialStatus !== "DESCONOCIDA" && local.financial_status !== s.financialStatus) d.push("FINANCIAL_STATUS_MISMATCH");
  const ls = local.period_start ? local.period_start.slice(0, 10) : null;
  const le = local.period_end ? local.period_end.slice(0, 10) : null;
  if (s.periodStart != null && ls !== s.periodStart) d.push("PERIOD_MISMATCH");
  if (s.periodEnd != null && le !== s.periodEnd) d.push("PERIOD_MISMATCH");
  const ld = local.document_date ? local.document_date.slice(0, 10) : null;
  if (s.documentTypeCode != null && (local.document_type_code ?? null) !== s.documentTypeCode) d.push("DOCUMENT_MISMATCH");
  if (s.documentSerie != null && (local.receipt_serie ?? null) !== s.documentSerie) d.push("DOCUMENT_MISMATCH");
  if (s.documentNumber != null && (local.receipt_number ?? null) !== s.documentNumber) d.push("DOCUMENT_MISMATCH");
  if (s.documentDate != null && ld !== s.documentDate) d.push("DOCUMENT_MISMATCH");
  return [...new Set(d)];
}

function isPaidLocal(l: Row): boolean {
  if (l.financial_status === "PAGADA") return true;
  if (l.paid_amount != null && Number(l.paid_amount) > 0) return true;
  return l.accounting_status === "FACTURADO" && l.paid_at != null;
}

const num = (v: unknown) => (v == null ? 0 : Number(v));

async function main() {
  if (!existsSync(STAGING)) throw new Error(`Falta staging: ${STAGING}`);
  mkdirSync(OUT, { recursive: true });

  // 1. identidad: socCod -> personId -> documento
  const records = await prisma.$queryRawUnsafe<any[]>(`SELECT external_code, person_id FROM sie_associate_records WHERE person_id IS NOT NULL`);
  const codeToPerson = new Map<string, number>();
  for (const r of records) codeToPerson.set(String(r.external_code).trim(), Number(r.person_id));
  const persons = await prisma.$queryRawUnsafe<any[]>(`SELECT id, document_type::text AS dt, document_number FROM persons`);
  const personDoc = new Map<number, { dt: string; dn: string }>();
  for (const p of persons) personDoc.set(Number(p.id), { dt: String(p.dt), dn: String(p.document_number) });

  // 2. filas locales
  const localRows = await prisma.$queryRawUnsafe<any[]>(`
    SELECT id, person_id, institutional_code, source_key, source_payload_hash, concept, quota_number, year, currency,
           amount::text amount, accounting_status::text accounting_status, membership_type,
           to_char(paid_at,'YYYY-MM-DD') paid_at, to_char(period_start,'YYYY-MM-DD') period_start, to_char(period_end,'YYYY-MM-DD') period_end,
           receipt_serie, receipt_number, org_code, soc_cod, soc_pag_ite, quota_type,
           original_amount::text original_amount, original_currency, currency_normalized, paid_amount::text paid_amount, balance_amount::text balance_amount,
           financial_status::text financial_status, document_type_code, to_char(document_date,'YYYY-MM-DD') document_date,
           contract_version, voucher_number, voucher_request_id
    FROM associate_quotas`);
  const byLegacy = new Map<string, Row>();
  const bySource = new Map<string, Row>();
  const byNatural = new Map<string, Row[]>();
  const usedSourceKeys = new Set<string>();
  for (const r of localRows) {
    const row: Row = { ...r, id: Number(r.id), person_id: r.person_id == null ? null : Number(r.person_id), quota_number: r.quota_number == null ? null : Number(r.quota_number), year: Number(r.year), soc_pag_ite: r.soc_pag_ite == null ? null : Number(r.soc_pag_ite) };
    // legacy key real es reconstruible solo si tiene org/soc/ite
    if (row.org_code && row.soc_cod && row.soc_pag_ite != null) {
      const lk = `SIE|${row.org_code.trim()}|${row.soc_cod.trim()}|${row.soc_pag_ite}`;
      if (!byLegacy.has(lk)) byLegacy.set(lk, row);
    }
    bySource.set(row.source_key, row);
    usedSourceKeys.add(row.source_key);
    const natKey = `${row.person_id ?? "p" + row.institutional_code}|${row.concept}|${row.year}|${row.quota_number ?? "I"}`;
    if (!byNatural.has(natKey)) byNatural.set(natKey, []);
    byNatural.get(natKey)!.push(row);
  }

  const errors: { sourceKey: string; reason: string }[] = [];
  const claimedSourceKeys = new Set<string>();
  // truncar salidas
  writeFileSync(CLASSIFY, "", "utf8");
  writeFileSync(PLAN, "", "utf8");

  const agg = {
    records: 0, uniqueKeys: new Set<string>(), orgs: new Set<string>(), socCodes: new Set<string>(),
    byType: {} as Record<string, number>, byYear: {} as Record<string, number>, byCurrency: {} as Record<string, number>,
    byFin: {} as Record<string, number>, byAccounting: {} as Record<string, number>,
    sumsByCurrency: {} as Record<string, { original: number; paid: number; balance: number; count: number }>,
    invalidYear: 0, missingSocPagIte: 0, missingQuotaNumber: 0, unknownCurrency: 0,
    indicators: {} as Record<string, number>,
  };
  const catSummary: Record<string, number> = {};
  const excludedByType: Record<string, number> = {};

  const rl = createInterface({ input: createReadStream(STAGING), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    const raw = JSON.parse(line) as SourceRecord;
    const rawType = typeof raw.tipoLineaOriginal === "string" ? raw.tipoLineaOriginal.trim().toUpperCase() : "(vacio)";
    if (TYPES.size > 0 && !TYPES.has(rawType)) { excludedByType[rawType] = (excludedByType[rawType] ?? 0) + 1; continue; }
    agg.records += 1;
    const s = canonical(raw);
    agg.uniqueKeys.add(s.legacyKey);
    agg.orgs.add(s.org);
    if (s.socCod) agg.socCodes.add(s.socCod);
    agg.byType[s.tipo || "(vacio)"] = (agg.byType[s.tipo || "(vacio)"] ?? 0) + 1;
    agg.byYear[String(s.anio)] = (agg.byYear[String(s.anio)] ?? 0) + 1;
    agg.byCurrency[s.currencyNormalized ?? "(desconocida)"] = (agg.byCurrency[s.currencyNormalized ?? "(desconocida)"] ?? 0) + 1;
    agg.byFin[s.financialStatus] = (agg.byFin[s.financialStatus] ?? 0) + 1;
    agg.byAccounting[s.accountingStatus] = (agg.byAccounting[s.accountingStatus] ?? 0) + 1;
    if (Array.isArray(raw.indicadoresCalidadFinanciera)) for (const ind of raw.indicadoresCalidadFinanciera) if (typeof ind === "string") agg.indicators[ind] = (agg.indicators[ind] ?? 0) + 1;
    const curKey = s.currencyNormalized ?? "(desconocida)";
    if (!agg.sumsByCurrency[curKey]) agg.sumsByCurrency[curKey] = { original: 0, paid: 0, balance: 0, count: 0 };
    if (s.originalAmount != null) agg.sumsByCurrency[curKey].original += Number(s.originalAmount);
    if (s.paidAmount != null) agg.sumsByCurrency[curKey].paid += Number(s.paidAmount);
    if (s.balanceAmount != null) agg.sumsByCurrency[curKey].balance += Number(s.balanceAmount);
    agg.sumsByCurrency[curKey].count += 1;

    // validaciones duras
    let category = "MATCH";
    let reason = "";
    let local: Row | undefined;
    if (!Number.isSafeInteger(s.socPagIte) || s.socPagIte < 0) { category = "SOURCE_ERROR"; reason = "socPagIte invalido"; agg.missingSocPagIte += 1; }
    else if (!Number.isSafeInteger(s.anio) || s.anio < 1900 || s.anio > 2100) { category = "SOURCE_ERROR"; reason = `anio invalido (${s.anio})`; agg.invalidYear += 1; }
    else if (s.concept === "CUOTA" && (s.quotaNumber == null || s.quotaNumber < 1)) { category = "SOURCE_ERROR"; reason = "CUOTA sin numeroCuotaFuncional"; agg.missingQuotaNumber += 1; }
    else {
      local = byLegacy.get(s.legacyKey);
      if (local) {
        const sameIdentity = local.concept === s.concept
          && (s.concept !== "CUOTA" || local.quota_number === s.quotaNumber)
          && local.year === s.anio;
        if (!sameIdentity) { category = "REUSED_LEGACY_KEY"; reason = `local year=${local.year} qn=${local.quota_number} concept=${local.concept} vs source year=${s.anio} qn=${s.quotaNumber} concept=${s.concept}`; }
        else if (local.voucher_number != null || local.voucher_request_id != null) { category = "REQUIRES_REVIEW"; reason = "Cuota local con voucher vinculado"; }
        else {
          const localPaid = isPaidLocal(local);
          const srcDebt = s.balanceAmount != null && Number(s.balanceAmount) > 0 && (s.financialStatus === "PENDIENTE" || s.financialStatus === "PARCIAL");
          const srcUnknown = s.financialStatus === "DESCONOCIDA";
          const paidDowngrade = localPaid && (srcDebt || s.financialStatus === "PENDIENTE" || s.financialStatus === "PARCIAL" || s.financialStatus === "ANULADA");
          const paidReduce = local.paid_amount != null && s.paidAmount != null && Number(s.paidAmount) < Number(local.paid_amount);
          if (paidDowngrade || paidReduce) { category = "FINANCIAL_CONFLICT"; reason = `localPaid=${localPaid} localPaidAmt=${local.paid_amount} srcFin=${s.financialStatus} srcBal=${s.balanceAmount}`; }
          else {
            const d = differences(local, s);
            if (d.length === 0) { category = "MATCH"; reason = "sin diferencias"; }
            else if (srcUnknown && d.every((x) => x === "FINANCIAL_DATA_PENDING" || x === "FINANCIAL_STATUS_MISMATCH")) { category = "ENRICH"; reason = "enriquecer datos pendientes (estado fuente desconocido)"; }
            else { category = "ENRICH"; reason = d.join(","); }
          }
        }
      } else {
        // sin legacy: intentar identidad natural
        const personId = codeToPerson.get(s.socCod) ?? null;
        const doc = personId != null ? personDoc.get(personId) : undefined;
        const natKey = `${personId ?? "p" + s.socCod}|${s.concept}|${s.anio}|${s.concept === "CUOTA" ? s.quotaNumber : "I"}`;
        const naturals = byNatural.get(natKey) ?? [];
        const attach = naturals.filter((r) => r.person_id === personId || (personId == null && r.institutional_code === s.socCod));
        if (personId == null && doc == null) { category = "ORPHAN_ASSOCIATE"; reason = `socCod ${s.socCod} sin persona local`; }
        else if (attach.length > 1) { category = "POTENTIAL_DUPLICATE"; reason = `multiples filas locales por identidad natural (${attach.length})`; }
        else if (attach.length === 1) {
          const a = attach[0];
          if (a.org_code && a.soc_cod && a.soc_pag_ite != null) { category = "POTENTIAL_DUPLICATE"; reason = `fila local ya codificada con otro legacy ${a.org_code}|${a.soc_cod}|${a.soc_pag_ite}`; }
          else if (a.voucher_number != null || a.voucher_request_id != null) { category = "REQUIRES_REVIEW"; reason = "fila local sin codigo con voucher"; }
          else { category = "SAFE_REATTRIBUTION"; local = a; reason = "unica coincidencia natural, fila local sin codigo SIE"; }
        } else {
          category = "INSERT"; reason = "no existe local por legacy ni natural";
        }
      }
    }

    // para INSERT/insert-like: estimar colision de sourceKey natural
    let proposedSourceKey: string | null = null;
    if (category === "INSERT" || category === "ENRICH" || category === "MATCH" || category === "SAFE_REATTRIBUTION") {
      const personId = local?.person_id ?? codeToPerson.get(s.socCod) ?? null;
      const doc = personId != null ? personDoc.get(personId) : undefined;
      if (s.concept === "CUOTA" && doc) {
        const ph = sha256(`${doc.dt}|${doc.dn.trim()}`);
        const natural = `SIE|${ph}|CUOTA|${s.anio}|${s.quotaNumber}`;
        proposedSourceKey = usedSourceKeys.has(natural) || claimedSourceKeys.has(natural) ? s.legacyKey : natural;
        claimedSourceKeys.add(proposedSourceKey);
      } else if (s.concept === "INSCRIPCION") {
        proposedSourceKey = s.legacyKey;
      }
    }

    catSummary[category] = (catSummary[category] ?? 0) + 1;
    const cls = {
      sourceKey: s.legacyKey, category, reason,
      personId: local?.person_id ?? codeToPerson.get(s.socCod) ?? null,
      localId: local?.id ?? null,
      org: s.org, socCod: s.socCod, socPagIte: s.socPagIte, concept: s.concept,
      year: s.anio, quotaNumber: s.quotaNumber, currency: s.currencyNormalized,
      originalAmount: s.originalAmount, paidAmount: s.paidAmount, balanceAmount: s.balanceAmount,
      financialStatus: s.financialStatus, accountingStatus: s.accountingStatus,
      proposedSourceKey,
    };
    appendFileSync(CLASSIFY, JSON.stringify(cls) + "\n", "utf8");
    if (["INSERT", "ENRICH", "SAFE_REATTRIBUTION"].includes(category)) {
      appendFileSync(PLAN, JSON.stringify({ ...cls, op: category, financial: {
        orgCode: s.org, socCod: s.socCod, socPagIte: s.socPagIte, quotaType: s.tipo,
        amount: s.amount, currency: s.currency, accountingStatus: s.accountingStatus, membershipType: s.membershipType,
        originalAmount: s.originalAmount, originalCurrency: s.originalCurrency, currencyNormalized: s.currencyNormalized,
        paidAmount: s.paidAmount, balanceAmount: s.balanceAmount, financialStatus: s.financialStatus,
        paidAt: s.paidAt, periodStart: s.periodStart, periodEnd: s.periodEnd,
        documentTypeCode: s.documentTypeCode, documentSerie: s.documentSerie, documentNumber: s.documentNumber, documentDate: s.documentDate,
        contractVersion: "v2", legacyKey: s.legacyKey, payloadHash: s.payloadHash,
        serviceReferences: raw.referenciasServiciosContables ?? [],
        quality: { source: "SIE_V2", indicators: raw.indicadoresCalidadFinanciera ?? [], saldoConsistente: raw.saldoConsistente, periodoValido: raw.periodoValido, importesConocidos: raw.importesConocidos, clasificacionDatosDesconocidos: raw.clasificacionDatosDesconocidos },
      } }) + "\n", "utf8");
    }
    if (category === "SOURCE_ERROR" && errors.length < 500) errors.push({ sourceKey: s.legacyKey, reason });
  }

  const summary = {
    generatedAt: new Date().toISOString(),
    filter: { types: [...TYPES], excludedByType },
    source: { records: agg.records, uniqueKeys: agg.uniqueKeys.size, orgs: agg.orgs.size, socCodes: agg.socCodes.size },
    local: { rows: localRows.length, withLegacy: byLegacy.size },
    categories: Object.fromEntries(Object.entries(catSummary).sort((a, b) => b[1] - a[1])),
    invalidYear: agg.invalidYear, missingSocPagIte: agg.missingSocPagIte, missingQuotaNumber: agg.missingQuotaNumber,
    byType: agg.byType, byYear: agg.byYear, byCurrency: agg.byCurrency, byFin: agg.byFin, byAccounting: agg.byAccounting,
    sumsByCurrency: agg.sumsByCurrency, topIndicators: Object.fromEntries(Object.entries(agg.indicators).sort((a, b) => b[1] - a[1]).slice(0, 20)),
    sourceErrors: errors,
  };
  writeFileSync(SUMMARY, JSON.stringify(summary, null, 2), "utf8");
  writeFileSync(AGG, JSON.stringify({ generatedAt: summary.generatedAt, ...agg, uniqueKeys: agg.uniqueKeys.size, orgs: agg.orgs.size, socCodes: agg.socCodes.size }, null, 2), "utf8");
  console.log(JSON.stringify({ categories: summary.categories, source: summary.source, local: summary.local }, null, 2));
}

main().catch((e) => { console.error("ERROR", (e as Error).message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
