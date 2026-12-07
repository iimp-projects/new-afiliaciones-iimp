"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, CheckCircle2, Loader2, Upload, X } from "lucide-react";
import { toast } from "sonner";
import type { TariffImportExecution, TariffImportPreview } from "../Models/QuotaTariff";
import { executeTariffImport, previewTariffImport } from "../Services/quotaTariffApiClient";
import { categoryLabel, issueLabel, planActionLabel, tariffMoney } from "./tariffUi";

type Props = { canWrite: boolean; onClose: () => void; onImported: () => void };

export function TariffImportModal({ canWrite, onClose, onImported }: Props) {
  const [mounted, setMounted] = useState(false);
  const [preview, setPreview] = useState<TariffImportPreview | null>(null);
  const [execution, setExecution] = useState<TariffImportExecution | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setMounted(true);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const timer = window.setTimeout(() => closeRef.current?.focus(), 50);
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape" && !running) onClose(); };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.clearTimeout(timer);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose, running]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    previewTariffImport()
      .then((data) => { if (active) setPreview(data); })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "No se pudo leer ABTSO10."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  if (!mounted) return null;

  const run = async () => {
    if (!preview || !canWrite) return;
    setRunning(true);
    setError(null);
    try {
      const result = await executeTariffImport("Importación local desde ABTSO10");
      setExecution(result);
      toast.success("Importación de tarifas completada.");
      onImported();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "No se pudo importar las tarifas.";
      setError(message);
      toast.error(message);
    } finally {
      setRunning(false);
    }
  };

  const counts = preview?.counts;

  return createPortal(
    <div className="fixed inset-0 z-[270] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]" onMouseDown={(event) => { if (event.target === event.currentTarget && !running) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="tariff-import-title" className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#E4E2E0] bg-white shadow-2xl">
        <header className="flex items-start justify-between gap-3 border-b border-[#E4E2E0] px-5 py-4">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#FDFBF8] text-[#7F561E]"><Upload size={18} /></span>
            <div>
              <h2 id="tariff-import-title" className="text-lg font-semibold tracking-tight text-[#1a1c1c]">Importar tarifas desde ABTSO10</h2>
              <p className="mt-0.5 text-xs font-medium text-[#5F5E5D]">Primero se muestra la vista previa. La importación solo se ejecuta al confirmar.</p>
            </div>
          </div>
          <button ref={closeRef} type="button" onClick={onClose} disabled={running} aria-label="Cerrar" className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"><X size={18} /></button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {loading && <div className="flex items-center justify-center gap-2 py-12 text-sm font-medium text-slate-500"><Loader2 size={16} className="animate-spin" /> Leyendo ABTSO10 (solo lectura)...</div>}
          {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800">{error}</div>}

          {execution && (
            <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800">
              <p className="flex items-center gap-2 font-semibold"><CheckCircle2 size={15} /> Importación {execution.status === "SUCCEEDED" ? "completada" : "parcial"}</p>
              <p className="mt-1">Nuevas {execution.rowsInserted} · Actualizadas {execution.rowsUpdated} · Sin cambio {execution.rowsUnchanged} · Conflictos {execution.conflicts}</p>
            </div>
          )}

          {preview && !execution && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Stat label="Configuraciones" value={preview.annualConfigurations} />
                <Stat label="Variantes origen" value={preview.variantsPresent} />
                <Stat label="Tarifas normalizadas" value={preview.normalizedTariffs} />
                <Stat label="Ausentes en origen" value={preview.missingInSource} />
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Stat label="Nuevas" value={counts?.INSERT ?? 0} tone="text-emerald-700" />
                <Stat label="Actualizan" value={counts?.UPDATE ?? 0} tone="text-amber-700" />
                <Stat label="Sin cambio" value={counts?.UNCHANGED ?? 0} />
                <Stat label="Conflictos" value={(counts?.CONFLICT_MANUAL ?? 0) + (counts?.CONFLICT_RETIRED ?? 0) + (counts?.CONFLICT_INERT ?? 0)} tone="text-rose-700" />
              </div>

              {preview.issues.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
                  <p className="flex items-center gap-2 text-xs font-semibold text-amber-900"><AlertTriangle size={14} /> Incidencias ({preview.issues.length})</p>
                  <ul className="mt-2 max-h-32 space-y-1 overflow-y-auto text-[11px] text-amber-900">
                    {preview.issues.slice(0, 20).map((issue, index) => (
                      <li key={`${issue.code}-${index}`}><span className="font-semibold">{issueLabel(issue.code)}</span>{issue.legacyYear ? ` · ${issue.legacyYear}` : ""}: {issue.message}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full min-w-[640px] text-left text-[12px]">
                  <thead className="border-b border-slate-200 bg-slate-50/80 text-[10px] font-black uppercase tracking-widest text-slate-400">
                    <tr><th className="px-3 py-2.5">Año</th><th className="px-3 py-2.5">Tarifa</th><th className="px-3 py-2.5">Importe</th><th className="px-3 py-2.5">Acción</th></tr>
                  </thead>
                  <tbody>
                    {preview.sample.map((item, index) => (
                      <tr key={`${item.year}-${item.category}-${item.variant}-${index}`} className="border-b border-slate-100 last:border-0">
                        <td className="px-3 py-2 font-semibold text-slate-700">{item.year}</td>
                        <td className="px-3 py-2 text-slate-600">{categoryLabel(item.category, item.variant)}</td>
                        <td className="px-3 py-2 font-semibold text-slate-700">{tariffMoney(item.amount, item.currency)}</td>
                        <td className="px-3 py-2 text-slate-600">{planActionLabel(item.action)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-[11px] leading-5 text-[#827568]">NULL no es cero; el colaborador ausente no significa gratuidad; el Estudiante en 0 es válido; EG se conserva como histórico inerte. No se eliminan tarifas locales ausentes en el origen.</p>
            </div>
          )}
        </div>

        <footer className="flex items-center justify-between gap-2 border-t border-[#E4E2E0] bg-[#FDFBF8] px-5 py-3">
          <button type="button" onClick={onClose} disabled={running} className="h-9 rounded-lg border border-[#E4E2E0] bg-white px-4 text-xs font-semibold text-[#5F5E5D] hover:bg-slate-50 disabled:opacity-40">{execution ? "Cerrar" : "Cancelar"}</button>
          {!execution && (
            <button type="button" onClick={() => void run()} disabled={running || loading || !preview || !canWrite} className="inline-flex h-9 items-center gap-2 rounded-lg bg-[#7F561E] px-4 text-xs font-semibold text-white hover:bg-[#5F3E11] disabled:cursor-not-allowed disabled:opacity-40">
              {running && <Loader2 size={14} className="animate-spin" />}
              {running ? "Importando..." : "Confirmar importación"}
            </button>
          )}
        </footer>
      </section>
    </div>,
    document.body,
  );
}

function Stat({ label, value, tone = "text-[#1a1c1c]" }: { label: string; value: number; tone?: string }) {
  return <div className="rounded-xl border border-[#E4E2E0] bg-[#FDFBF8] px-3 py-2"><p className="text-[10px] font-bold uppercase tracking-wide text-[#827568]">{label}</p><p className={`mt-0.5 text-lg font-semibold tabular-nums ${tone}`}>{value}</p></div>;
}
