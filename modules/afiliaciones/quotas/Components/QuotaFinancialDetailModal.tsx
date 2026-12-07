"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Wallet, X } from "lucide-react";
import type { QuotaFinancialState } from "@prisma/client";
import type { QuotaHistoryRow } from "../Models/QuotaAdmin";
import { accountingStatusLabel, accountingStatusTone, formatDate, formatMoney, financialStateLabel, financialStateTone } from "./quotaUi";

type Quality = {
  indicators?: string[];
  saldoConsistente?: boolean | null;
  periodoValido?: boolean | null;
  importesConocidos?: boolean | null;
  clasificacionDatosDesconocidos?: string | null;
};

type Props = { row: QuotaHistoryRow; onClose: () => void };

function qualityOf(row: QuotaHistoryRow): Quality {
  if (row.financialDataQuality && typeof row.financialDataQuality === "object") return row.financialDataQuality as Quality;
  return {};
}

function displayCurrency(row: QuotaHistoryRow): string {
  if (row.currencyNormalized === "USD") return "US$";
  if (row.currencyNormalized === "PEN") return "S/";
  return row.originalCurrency?.toUpperCase().includes("US$") ? "US$" : row.currency;
}

function knownMoney(value: string | null | undefined, currency: string): string {
  return value == null ? "Dato no disponible" : formatMoney(value, currency);
}

function isZero(value: string | null | undefined): boolean {
  return value != null && Number(value) === 0;
}

export function QuotaFinancialDetailModal({ row, onClose }: Props) {
  const [mounted, setMounted] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const quality = qualityOf(row);
  const currency = displayCurrency(row);
  const inconsistent = quality.saldoConsistente === false || (quality.indicators ?? []).includes("BALANCE_INCONSISTENT");
  const v2 = row.contractVersion === "v2";

  useEffect(() => {
    setMounted(true);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const timer = window.setTimeout(() => closeRef.current?.focus(), 50);
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.clearTimeout(timer);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  if (!mounted) return null;

  const documentLabel = [row.documentTypeCode, row.receiptSerie, row.receiptNumber].filter(Boolean).join(" ");
  const status = row.financialStatus as QuotaFinancialState | null;

  return createPortal(
    <div className="fixed inset-0 z-[270] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="quota-financial-title" className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#E4E2E0] bg-white shadow-2xl">
        <header className="flex items-start justify-between gap-3 border-b border-[#E4E2E0] px-5 py-4">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#FDFBF8] text-[#7F561E]"><Wallet size={18} /></span>
            <div>
              <h2 id="quota-financial-title" className="text-lg font-semibold tracking-tight text-[#1a1c1c]">Detalle financiero de la cuota</h2>
              <p className="mt-0.5 text-xs font-medium text-[#5F5E5D]">Información de solo lectura del espejo SIE. No corrige saldos ni documentos.</p>
            </div>
          </div>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Cerrar" className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><X size={18} /></button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <span className={`inline-flex rounded-full border px-2.5 py-1 text-[10px] font-bold ${financialStateTone(status)}`}>{financialStateLabel(status)}</span>
            <span className={`inline-flex rounded-full border px-2.5 py-1 text-[10px] font-bold ${accountingStatusTone(row.accountingStatus)}`}>{accountingStatusLabel(row.accountingStatus)}</span>
            {inconsistent && <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-1 text-[10px] font-bold text-rose-700"><AlertTriangle size={12} /> Saldo inconsistente</span>}
            {!v2 && <span className="inline-flex rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10px] font-bold text-amber-800">Sin enriquecimiento v2</span>}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Asociado / código institucional" value={row.institutionalCode ?? "Sin código"} />
            <Field label="SocCod de la cuota" value={row.socCod ?? row.institutionalCode ?? "Dato no disponible"} />
            <Field label="Ítem de cuota (SocPagIte)" value={row.socPagIte == null ? "Dato no disponible" : String(row.socPagIte)} />
            <Field label="Tipo de línea" value={row.quotaType ?? (row.concept === "CUOTA" ? "C" : "I")} />
            <Field label="Año" value={String(row.year)} />
            <Field label="Periodo de membresía" value={row.periodStart || row.periodEnd ? `${formatDate(row.periodStart)} – ${formatDate(row.periodEnd)}` : "Dato no disponible"} />
            <Field label="Importe original" value={knownMoney(row.originalAmount, currency)} zero={isZero(row.originalAmount)} />
            <Field label="Importe abonado" value={knownMoney(row.paidAmount, currency)} zero={isZero(row.paidAmount)} />
            <Field label="Saldo pendiente" value={inconsistent ? `${knownMoney(row.balanceAmount, currency)} · no confiable` : knownMoney(row.balanceAmount, currency)} zero={isZero(row.balanceAmount)} warn={inconsistent} />
            <Field label="Moneda" value={currency} />
            <Field label="Documento contable" value={documentLabel || "Sin documento"} />
            <Field label="Fecha del documento" value={row.documentDate ? formatDate(row.documentDate) : "Dato no disponible"} />
            <Field label="Comprobante" value={row.receiptSerie || row.receiptNumber ? `${row.receiptSerie ?? ""} ${row.receiptNumber ?? ""}`.trim() : "Sin comprobante"} />
            <Field label="Contrato" value={v2 ? "v2" : "v1 (sin datos financieros v2)"} />
          </div>

          {(quality.indicators ?? []).length > 0 && (
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/70 p-3">
              <p className="text-xs font-semibold text-amber-900">Indicadores de calidad financiera</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {(quality.indicators ?? []).map((indicator) => <span key={indicator} className="rounded-md bg-white px-2 py-1 text-[10px] font-semibold text-amber-800">{indicator}</span>)}
              </div>
              {quality.clasificacionDatosDesconocidos && <p className="mt-2 text-[11px] text-amber-800">Clasificación: {quality.clasificacionDatosDesconocidos}</p>}
            </div>
          )}
        </div>

        <footer className="flex justify-end border-t border-[#E4E2E0] bg-[#FDFBF8] px-5 py-3">
          <button type="button" onClick={onClose} className="h-9 rounded-lg border border-[#E4E2E0] bg-white px-4 text-xs font-semibold text-[#5F5E5D] hover:bg-slate-50">Cerrar</button>
        </footer>
      </section>
    </div>,
    document.body,
  );
}

function Field({ label, value, zero, warn }: { label: string; value: string; zero?: boolean; warn?: boolean }) {
  return (
    <div className="rounded-xl border border-[#E4E2E0] bg-[#FDFBF8] px-3 py-2.5">
      <p className="text-[10px] font-bold uppercase tracking-wide text-[#827568]">{label}</p>
      <p className={`mt-1 flex items-center gap-1.5 text-sm font-semibold ${warn ? "text-rose-700" : "text-[#1a1c1c]"}`}>
        {value}
        {zero && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[9px] font-bold text-slate-500">0</span>}
      </p>
    </div>
  );
}
