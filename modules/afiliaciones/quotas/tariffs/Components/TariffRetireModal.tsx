"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, X } from "lucide-react";
import { toast } from "sonner";
import type { TariffYearConfig } from "../Models/QuotaTariff";
import { TariffApiError, retireTariffYear } from "../Services/quotaTariffApiClient";

type Props = { year: number; onClose: () => void; onRetired: (config: TariffYearConfig) => void };

export function TariffRetireModal({ year, onClose, onRetired }: Props) {
  const [mounted, setMounted] = useState(false);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setMounted(true);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const timer = window.setTimeout(() => closeRef.current?.focus(), 50);
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape" && !saving) onClose(); };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.clearTimeout(timer);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose, saving]);

  if (!mounted) return null;

  const confirm = async () => {
    if (reason.trim().length < 3) {
      setError("Indica el motivo del retiro (mínimo 3 caracteres).");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const config = await retireTariffYear(year, reason.trim());
      toast.success(`Tarifa ${year} retirada.`);
      onRetired(config);
      onClose();
    } catch (cause) {
      const message = cause instanceof TariffApiError ? cause.message : "No se pudo retirar la tarifa.";
      setError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[270] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="tariff-retire-title" className="w-full max-w-md overflow-hidden rounded-2xl border border-[#E4E2E0] bg-white shadow-2xl">
        <header className="flex items-start justify-between gap-3 border-b border-[#E4E2E0] px-5 py-4">
          <div>
            <h2 id="tariff-retire-title" className="text-lg font-semibold tracking-tight text-[#1a1c1c]">Retirar tarifa {year}</h2>
            <p className="mt-0.5 text-xs font-medium text-[#5F5E5D]">Solo se permite un año futuro y sin cuotas locales. Queda en el historial.</p>
          </div>
          <button ref={closeRef} type="button" onClick={onClose} disabled={saving} aria-label="Cerrar" className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"><X size={18} /></button>
        </header>
        <div className="px-5 py-4">
          <label className="block text-xs font-semibold text-[#5F5E5D]">
            Motivo
            <textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} maxLength={250} className="mt-1.5 w-full rounded-lg border border-[#E4E2E0] bg-white px-3 py-2 text-sm font-medium text-[#1a1c1c] outline-none focus:border-[#C39254]" />
          </label>
          {error && <div role="alert" className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800">{error}</div>}
        </div>
        <footer className="flex items-center justify-end gap-2 border-t border-[#E4E2E0] bg-[#FDFBF8] px-5 py-3">
          <button type="button" onClick={onClose} disabled={saving} className="h-9 rounded-lg border border-[#E4E2E0] bg-white px-4 text-xs font-semibold text-[#5F5E5D] hover:bg-slate-50 disabled:opacity-40">Cancelar</button>
          <button type="button" onClick={() => void confirm()} disabled={saving} className="inline-flex h-9 items-center gap-2 rounded-lg bg-[#7F561E] px-4 text-xs font-semibold text-white hover:bg-[#5F3E11] disabled:cursor-not-allowed disabled:opacity-40">
            {saving && <Loader2 size={14} className="animate-spin" />}
            {saving ? "Retirando..." : "Retirar tarifa"}
          </button>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
