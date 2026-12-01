"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, CheckCircle2, Loader2, X } from "lucide-react";
import type { QuotaCreationPreview, QuotaCreationResult } from "../Models/QuotaCreation";
import { QuotaCreationApiError, createQuota, previewQuotaCreation } from "../Services/quotaCreationApi";

type Props = {
  personId: number;
  onClose: () => void;
  onCreated: () => void;
};

export function QuotaCreationModal({ personId, onClose, onCreated }: Props) {
  const [mounted, setMounted] = useState(false);
  const [preview, setPreview] = useState<QuotaCreationPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [result, setResult] = useState<QuotaCreationResult | null>(null);
  const [idempotencyKey] = useState(() => newIdempotencyKey());
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => { setMounted(true); }, []);

  const loadPreview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await previewQuotaCreation(personId);
      setPreview(data);
    } catch (cause) {
      setError(cause instanceof QuotaCreationApiError ? cause.message : "No se pudo consultar la vista previa.");
    } finally {
      setLoading(false);
    }
  }, [personId]);

  useEffect(() => {
    void loadPreview();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const timer = window.setTimeout(() => closeRef.current?.focus(), 50);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.clearTimeout(timer);
    };
  }, [loadPreview]);

  const canConfirm = Boolean(preview?.preview.puede) && !loading && !creating && !result;
  const amount = useMemo(() => {
    if (!preview?.preview.importe) return "No disponible";
    const value = Number(preview.preview.importe);
    if (!Number.isFinite(value)) return preview.preview.importe;
    return `${preview.preview.moneda === "US$" ? "US$" : "S/"} ${value.toFixed(2)}`;
  }, [preview]);

  const confirm = async () => {
    if (!canConfirm) return;
    setCreating(true);
    setError(null);
    try {
      const data = await createQuota(personId, idempotencyKey);
      setResult(data);
      setUncertain(false);
    } catch (cause) {
      if (cause instanceof QuotaCreationApiError) {
        setError(cause.message);
        setUncertain(cause.code === "SIE_OPERATION_UNCERTAIN");
      } else {
        setError("No se pudo crear la cuota. Inténtalo nuevamente.");
        setUncertain(false);
      }
    } finally {
      setCreating(false);
    }
  };

  const verify = async () => {
    setError(null);
    setUncertain(false);
    await loadPreview();
  };

  const retrySameKey = () => {
    if (!uncertain) return;
    setError(null);
    void confirm();
  };

  const close = () => {
    if (creating) return;
    if (result) onCreated();
    onClose();
  };

  if (!mounted) return null;

  return createPortal(
    <div className="fixed inset-0 z-[260] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="quota-create-title" className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[#E4E2E0] bg-white shadow-2xl">
        <header className="flex items-start justify-between gap-3 border-b border-[#E4E2E0] px-5 py-4">
          <div>
            <h2 id="quota-create-title" className="text-lg font-semibold tracking-tight text-[#1a1c1c]">Crear cuota</h2>
            <p className="mt-0.5 text-xs font-medium text-[#5F5E5D]">SIE calcula el siguiente período; Afiliaciones solo muestra y confirma.</p>
          </div>
          <button ref={closeRef} type="button" onClick={close} disabled={creating} aria-label="Cerrar" className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"><X size={18} /></button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {loading && <div className="space-y-3"><div className="h-16 animate-pulse rounded-xl bg-slate-100" /><div className="h-28 animate-pulse rounded-xl bg-slate-100" /></div>}
          {!loading && preview && !result && (
            <div className="space-y-4">
              <div className="rounded-xl border border-[#E4E2E0] bg-[#FDFBF8] p-4">
                <p className="text-sm font-semibold text-[#1a1c1c]">{preview.identity.fullName}</p>
                <p className="mt-0.5 text-xs font-medium text-[#5F5E5D]">{preview.identity.documentType} {preview.identity.documentNumber}</p>
                <p className="mt-1 text-xs font-semibold text-[#7F561E]">Código SIE {preview.identity.institutionalCode}</p>
              </div>

              <dl className="grid grid-cols-2 gap-3 rounded-xl border border-[#E4E2E0] p-4 text-xs">
                <Detail label="Tipo" value={membershipTypeLabel(preview.preview.tipo)} />
                <Detail label="Concepto" value="Cuota de membresía" />
                <Detail label="Período" value={periodLabel(preview.preview.inicio, preview.preview.fin)} />
                <Detail label="Año" value={preview.preview.anio ? String(preview.preview.anio) : "No disponible"} />
                <Detail label="Importe" value={amount} />
                <Detail label="Moneda" value={preview.preview.moneda ?? "No disponible"} />
              </dl>

              {preview.preview.anticipada && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-900">
                  Es una cuota anticipada: la membresía ya tiene cuota hasta {formatDate(preview.preview.ultimaFin)}. No cambia el fin de membresía ni registra pago.
                </div>
              )}

              {!preview.preview.puede && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-900">
                  {preview.preview.motivo ?? "SIE no permite crear la siguiente cuota en este momento."}
                </div>
              )}

              <p className="text-[11px] leading-5 text-[#827568]">Crear una cuota no la factura, no registra un pago, no emite comprobante y no renueva automáticamente la membresía. La fecha y el importe son determinados por SIE.</p>
            </div>
          )}

          {error && (
            <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs leading-5 text-rose-800">
              <p className="font-semibold">{error}</p>
              {uncertain && <p className="mt-1">La operación puede haberse registrado. Actualiza el detalle antes de reintentar; si reintentas, se usará la misma clave de idempotencia.</p>}
            </div>
          )}

          {result && (
            <div className="space-y-3">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                <p className="flex items-center gap-2 text-sm font-semibold text-emerald-800"><CheckCircle2 size={17} /> {result.message}</p>
                <p className="mt-1 text-xs text-emerald-700">Período: {periodLabel(result.preview.inicio, result.preview.fin)} · Importe: {formatAmount(result.preview.importe, result.preview.moneda)}</p>
                {result.idempotent && <p className="mt-1 text-xs text-emerald-700">SIE devolvió la cuota existente para esta clave; no se duplicó.</p>}
              </div>
              {result.syncStatus !== "SYNCED" && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-900">
                  <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                  <p>{result.syncMessage ?? "La cuota fue registrada en SIE, pero la actualización local quedó pendiente. Actualiza el detalle para reconciliarla."}</p>
                </div>
              )}
            </div>
          )}
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E4E2E0] bg-[#FDFBF8] px-5 py-3">
          <button type="button" onClick={close} disabled={creating} className="h-9 rounded-lg border border-[#E4E2E0] bg-white px-4 text-xs font-semibold text-[#5F5E5D] hover:bg-slate-50 disabled:opacity-40">{result ? "Cerrar" : "Cancelar"}</button>
          {!result && uncertain && <div className="flex items-center gap-2"><button type="button" onClick={() => void verify()} disabled={creating} className="h-9 rounded-lg border border-[#E4E2E0] bg-white px-3 text-xs font-semibold text-[#7F561E] hover:bg-[#FDFBF8]">Actualizar estado</button><button type="button" onClick={retrySameKey} disabled={creating} className="h-9 rounded-lg bg-[#7F561E] px-4 text-xs font-semibold text-white hover:bg-[#5F3E11] disabled:opacity-40">Reintentar misma clave</button></div>}
          {!result && !uncertain && <button type="button" onClick={() => void confirm()} disabled={!canConfirm} className="inline-flex h-9 items-center gap-2 rounded-lg bg-[#7F561E] px-4 text-xs font-semibold text-white hover:bg-[#5F3E11] disabled:cursor-not-allowed disabled:opacity-40">{creating && <Loader2 size={14} className="animate-spin" />}{creating ? "Creando..." : "Confirmar creación"}</button>}
          {result && <button type="button" onClick={() => { onCreated(); onClose(); }} className="h-9 rounded-lg bg-[#7F561E] px-4 text-xs font-semibold text-white hover:bg-[#5F3E11]">Actualizar detalle</button>}
        </footer>
      </section>
    </div>,
    document.body,
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return <div><dt className="text-[10px] font-bold uppercase tracking-wide text-[#827568]">{label}</dt><dd className="mt-0.5 font-semibold text-[#1a1c1c]">{value}</dd></div>;
}

function membershipTypeLabel(tipo: string | null): string {
  if (tipo === "A") return "Asociado activo";
  if (tipo === "E") return "Asociado estudiante";
  return tipo ?? "No disponible";
}

function periodLabel(start: string | null, end: string | null): string {
  if (!start && !end) return "No disponible";
  return `${formatDate(start) ?? "—"} — ${formatDate(end) ?? "—"}`;
}

function formatDate(value: string | null): string | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : value;
}

function formatAmount(amount: string | null, currency: string | null): string {
  if (amount == null) return "No disponible";
  const value = Number(amount);
  return `${currency === "US$" ? "US$" : "S/"} ${Number.isFinite(value) ? value.toFixed(2) : amount}`;
}

function newIdempotencyKey(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  return `quota-${Date.now()}-${Math.random().toString(36).slice(2, 18)}`;
}
