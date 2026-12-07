"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, Loader2, ShieldCheck, X } from "lucide-react";
import type { TariffReconciliationReport } from "../Models/QuotaTariff";
import { fetchTariffReconciliation } from "../Services/quotaTariffApiClient";
import { categoryLabel, differenceLabel, formatDateTime, issueLabel } from "./tariffUi";

type Props = { onClose: () => void };

export function TariffReconciliationModal({ onClose }: Props) {
  const [mounted, setMounted] = useState(false);
  const [report, setReport] = useState<TariffReconciliationReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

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

  useEffect(() => {
    let active = true;
    setReport(null);
    setError(null);
    fetchTariffReconciliation()
      .then((data) => { if (active) setReport(data); })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "No se pudo conciliar las tarifas."); });
    return () => { active = false; };
  }, []);

  if (!mounted) return null;

  return createPortal(
    <div className="fixed inset-0 z-[270] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="tariff-reconciliation-title" className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#E4E2E0] bg-white shadow-2xl">
        <header className="flex items-start justify-between gap-3 border-b border-[#E4E2E0] px-5 py-4">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#FDFBF8] text-[#7F561E]"><ShieldCheck size={18} /></span>
            <div>
              <h2 id="tariff-reconciliation-title" className="text-lg font-semibold tracking-tight text-[#1a1c1c]">Conciliación de tarifas</h2>
              <p className="mt-0.5 text-xs font-medium text-[#5F5E5D]">Comparación de solo lectura entre ABTSO10 y Afiliaciones. No corrige datos.</p>
            </div>
          </div>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Cerrar" className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><X size={18} /></button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {!report && !error && <div className="flex items-center justify-center gap-2 py-12 text-sm font-medium text-slate-500"><Loader2 size={16} className="animate-spin" /> Comparando origen y destino...</div>}
          {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800">{error}</div>}
          {report && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Stat label="Configuraciones origen" value={report.source.annualConfigurations} />
                <Stat label="Variantes origen" value={report.source.variantsPresent} />
                <Stat label="Tarifas normalizadas" value={report.source.normalizedTariffs} />
                <Stat label="Tarifas locales" value={report.target.totalTariffs} />
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Stat label="Coinciden" value={report.matched} tone="text-emerald-700" />
                <Stat label="Explicadas" value={report.explained} />
                <Stat label="Sin explicar" value={report.unexplained} tone={report.unexplained > 0 ? "text-rose-700" : "text-emerald-700"} />
                <Stat label="Diferencias" value={report.differences.length} tone={report.differences.length > 0 ? "text-amber-700" : "text-emerald-700"} />
              </div>

              {report.unexplained === 0 && report.differences.length === 0 ? (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800"><CheckCircle2 size={15} className="mr-1 inline" /> El 100 % de las variantes del origen está explicado y coincide con Afiliaciones.</div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full min-w-[760px] text-left text-[12px]">
                    <thead className="border-b border-slate-200 bg-slate-50/80 text-[10px] font-black uppercase tracking-widest text-slate-400">
                      <tr><th className="px-3 py-2.5">Código</th><th className="px-3 py-2.5">Año</th><th className="px-3 py-2.5">Tarifa</th><th className="px-3 py-2.5">Origen</th><th className="px-3 py-2.5">Destino</th><th className="px-3 py-2.5">Detalle</th></tr>
                    </thead>
                    <tbody>
                      {report.differences.slice(0, 200).map((item, index) => (
                        <tr key={`${item.code}-${item.year}-${item.membershipCategory}-${item.variant}-${index}`} className="border-b border-slate-100 last:border-0">
                          <td className="px-3 py-2 font-semibold text-amber-700">{differenceLabel(item.code)}</td>
                          <td className="px-3 py-2 text-slate-700">{item.year || "—"}</td>
                          <td className="px-3 py-2 text-slate-600">{categoryLabel(item.membershipCategory, item.variant)}</td>
                          <td className="px-3 py-2 text-slate-600">{item.sourceAmount ?? "—"}</td>
                          <td className="px-3 py-2 text-slate-600">{item.targetAmount ?? "—"}</td>
                          <td className="max-w-[260px] px-3 py-2 text-slate-500">{item.detail}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {report.notes.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-[11px] text-slate-600">
                  <p className="font-semibold text-slate-700">Notas informativas</p>
                  <ul className="mt-1 space-y-1">{report.notes.slice(0, 20).map((note, index) => <li key={`${note.code}-${index}`}><span className="font-semibold">{issueLabel(note.code)}</span>{note.legacyYear ? ` · ${note.legacyYear}` : ""}: {note.message}</li>)}</ul>
                </div>
              )}
              <p className="text-[11px] text-[#827568]">Generado: {formatDateTime(report.generatedAt)}. Las diferencias no se corrigen automáticamente.</p>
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

function Stat({ label, value, tone = "text-[#1a1c1c]" }: { label: string; value: number; tone?: string }) {
  return <div className="rounded-xl border border-[#E4E2E0] bg-[#FDFBF8] px-3 py-2"><p className="text-[10px] font-bold uppercase tracking-wide text-[#827568]">{label}</p><p className={`mt-0.5 text-lg font-semibold tabular-nums ${tone}`}>{value}</p></div>;
}
