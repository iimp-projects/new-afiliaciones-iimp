"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { History, Loader2, X } from "lucide-react";
import type { TariffHistoryEntry } from "../Models/QuotaTariff";
import { fetchTariffHistory } from "../Services/quotaTariffApiClient";
import { categoryLabel, formatDateTime, sourceLabel, statusLabel } from "./tariffUi";

type Props = { year: number; onClose: () => void };

export function TariffHistoryModal({ year, onClose }: Props) {
  const [mounted, setMounted] = useState(false);
  const [rows, setRows] = useState<TariffHistoryEntry[] | null>(null);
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
    setRows(null);
    setError(null);
    fetchTariffHistory(year)
      .then((data) => { if (active) setRows(data); })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "No se pudo cargar el historial."); });
    return () => { active = false; };
  }, [year]);

  if (!mounted) return null;

  return createPortal(
    <div className="fixed inset-0 z-[270] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="tariff-history-title" className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#E4E2E0] bg-white shadow-2xl">
        <header className="flex items-start justify-between gap-3 border-b border-[#E4E2E0] px-5 py-4">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#FDFBF8] text-[#7F561E]"><History size={18} /></span>
            <div>
              <h2 id="tariff-history-title" className="text-lg font-semibold tracking-tight text-[#1a1c1c]">Historial de tarifas {year}</h2>
              <p className="mt-0.5 text-xs font-medium text-[#5F5E5D]">Registro de solo lectura. No se puede editar.</p>
            </div>
          </div>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Cerrar" className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><X size={18} /></button>
        </header>

        <div className="min-h-0 flex-1 overflow-auto px-5 py-4">
          {rows == null && !error && <div className="flex items-center justify-center gap-2 py-12 text-sm font-medium text-slate-500"><Loader2 size={16} className="animate-spin" /> Cargando historial...</div>}
          {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800">{error}</div>}
          {rows != null && rows.length === 0 && <div className="rounded-xl border border-dashed border-slate-200 px-4 py-10 text-center text-sm font-medium text-slate-500">No hay modificaciones registradas para este año.</div>}
          {rows != null && rows.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-[12px]">
                <thead className="border-b border-slate-200 bg-slate-50/80 text-[10px] font-black uppercase tracking-widest text-slate-400">
                  <tr><th className="px-3 py-2.5">Fecha</th><th className="px-3 py-2.5">Usuario</th><th className="px-3 py-2.5">Tarifa</th><th className="px-3 py-2.5">Cambio</th><th className="px-3 py-2.5">Motivo</th><th className="px-3 py-2.5">Origen</th></tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id} className="border-b border-slate-100 last:border-0">
                      <td className="px-3 py-2.5 text-slate-500">{formatDateTime(row.createdAt)}</td>
                      <td className="px-3 py-2.5 font-semibold text-slate-700">{row.changedByName ?? "Sistema"}</td>
                      <td className="px-3 py-2.5 text-slate-600">{categoryLabel(row.membershipCategory, row.variant)}</td>
                      <td className="px-3 py-2.5 text-slate-600">
                        <span className="font-semibold">{row.previousAmount == null ? "—" : row.previousAmount}</span>
                        <span className="mx-1 text-slate-400">→</span>
                        <span className="font-semibold text-[#1a1c1c]">{row.newAmount}</span>
                        <span className="ml-2 text-[10px] text-slate-400">{statusLabel(row.newStatus)}</span>
                      </td>
                      <td className="max-w-[220px] px-3 py-2.5 text-slate-500">{row.reason ?? "—"}</td>
                      <td className="px-3 py-2.5 text-slate-500">{sourceLabel(row.source)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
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
