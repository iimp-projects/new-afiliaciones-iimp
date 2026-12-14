"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, CheckCircle2, Loader2, X } from "lucide-react";
import type { QuotaCreationPreview, QuotaCreationResult } from "../Models/QuotaCreation";
import { QuotaCreationApiError, createQuota, previewQuotaCreation } from "../Services/quotaCreationApi";

type Props = {
  personId: number;
  onClose: () => void;
  onCreated: () => void;
};

type LocalForm = {
  concept: "CUOTA" | "INSCRIPCION";
  year: string;
  quotaNumber: string;
  amount: string;
  currency: "S/" | "US$";
  periodStart: string;
  periodEnd: string;
};

const CONCEPT_OPTIONS: Array<{ value: LocalForm["concept"]; label: string }> = [
  { value: "CUOTA", label: "Cuota de membresía" },
  { value: "INSCRIPCION", label: "Inscripción" },
];

function defaultLocalForm(preview: QuotaCreationPreview): LocalForm {
  const year = preview.preview.anio ?? new Date().getUTCFullYear();
  return {
    concept: "CUOTA",
    year: String(year),
    quotaNumber: "1",
    amount: preview.preview.importe ?? "150",
    currency: preview.preview.moneda === "US$" ? "US$" : "S/",
    periodStart: `${year}-01-01`,
    periodEnd: `${year}-12-31`,
  };
}

function localFormIssues(form: LocalForm): string[] {
  const issues: string[] = [];
  const year = Number(form.year);
  if (!Number.isInteger(year) || year < 1900 || year > 2100) issues.push("El año debe estar entre 1900 y 2100.");
  const amount = Number(form.amount);
  if (!Number.isFinite(amount) || amount <= 0) issues.push("El importe debe ser un número positivo.");
  if (form.concept === "CUOTA") {
    const quotaNumber = Number(form.quotaNumber);
    if (!Number.isInteger(quotaNumber) || quotaNumber < 1) issues.push("La cuota requiere un número entero positivo.");
  }
  if (form.periodStart && form.periodEnd && form.periodStart > form.periodEnd) issues.push("El inicio del período no puede ser posterior al fin.");
  return issues;
}

export function QuotaCreationModal({ personId, onClose, onCreated }: Props) {
  const [mounted, setMounted] = useState(false);
  const [preview, setPreview] = useState<QuotaCreationPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [result, setResult] = useState<QuotaCreationResult | null>(null);
  const [idempotencyKey] = useState(() => newIdempotencyKey());
  const [localForm, setLocalForm] = useState<LocalForm | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => { setMounted(true); }, []);

  const loadPreview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await previewQuotaCreation(personId);
      setPreview(data);
      if (data.source === "POSTGRES") setLocalForm(defaultLocalForm(data));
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

  const isLocal = preview?.source === "POSTGRES";
  const issues = useMemo(() => (isLocal && localForm ? localFormIssues(localForm) : []), [isLocal, localForm]);
  const canConfirm = Boolean(preview) && !loading && !creating && !result && (isLocal ? issues.length === 0 : Boolean(preview?.preview.puede));
  const amount = useMemo(() => {
    if (isLocal && localForm) return formatAmount(localForm.amount, localForm.currency);
    if (!preview?.preview.importe) return "No disponible";
    const value = Number(preview.preview.importe);
    if (!Number.isFinite(value)) return preview.preview.importe;
    return `${preview.preview.moneda === "US$" ? "US$" : "S/"} ${value.toFixed(2)}`;
  }, [isLocal, localForm, preview]);

  const confirm = async () => {
    if (!canConfirm) return;
    setCreating(true);
    setError(null);
    try {
      const extra = isLocal && localForm
        ? {
            concept: localForm.concept,
            year: Number(localForm.year),
            ...(localForm.concept === "CUOTA" ? { quotaNumber: Number(localForm.quotaNumber) } : {}),
            amount: Number(localForm.amount),
            currency: localForm.currency,
            periodStart: localForm.periodStart || null,
            periodEnd: localForm.periodEnd || null,
          }
        : {};
      const data = await createQuota(personId, idempotencyKey, extra);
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
            <p className="mt-0.5 text-xs font-medium text-[#5F5E5D]">
              {isLocal ? "Registro local de Afiliaciones: no consulta ni escribe en el SIE." : "SIE calcula el siguiente período; Afiliaciones solo muestra y confirma."}
            </p>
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
                <p className="mt-1 text-xs font-semibold text-[#7F561E]">{preview.identity.institutionalCode ? `Código institucional ${preview.identity.institutionalCode}` : "Sin código institucional (registro local)"}</p>
              </div>

              {isLocal && localForm ? (
                <div className="space-y-3 rounded-xl border border-[#E4E2E0] p-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Field label="Concepto">
                      <select aria-label="Concepto" value={localForm.concept} onChange={(event) => setLocalForm({ ...localForm, concept: event.target.value as LocalForm["concept"] })} className="h-9 w-full rounded-lg border border-[#E4E2E0] bg-white px-3 text-sm font-medium text-[#1a1c1c]">
                        {CONCEPT_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                      </select>
                    </Field>
                    <Field label="Año">
                      <input aria-label="Año" inputMode="numeric" value={localForm.year} onChange={(event) => setLocalForm({ ...localForm, year: event.target.value })} className="h-9 w-full rounded-lg border border-[#E4E2E0] bg-white px-3 text-sm font-medium text-[#1a1c1c]" />
                    </Field>
                    {localForm.concept === "CUOTA" && (
                      <Field label="N.º de cuota">
                        <input aria-label="Número de cuota" inputMode="numeric" value={localForm.quotaNumber} onChange={(event) => setLocalForm({ ...localForm, quotaNumber: event.target.value })} className="h-9 w-full rounded-lg border border-[#E4E2E0] bg-white px-3 text-sm font-medium text-[#1a1c1c]" />
                      </Field>
                    )}
                    <Field label="Moneda">
                      <select aria-label="Moneda" value={localForm.currency} onChange={(event) => setLocalForm({ ...localForm, currency: event.target.value as LocalForm["currency"] })} className="h-9 w-full rounded-lg border border-[#E4E2E0] bg-white px-3 text-sm font-medium text-[#1a1c1c]">
                        <option value="S/">S/ Soles</option>
                        <option value="US$">US$ Dólares</option>
                      </select>
                    </Field>
                    <Field label="Importe">
                      <input aria-label="Importe" inputMode="decimal" value={localForm.amount} onChange={(event) => setLocalForm({ ...localForm, amount: event.target.value })} className="h-9 w-full rounded-lg border border-[#E4E2E0] bg-white px-3 text-sm font-medium text-[#1a1c1c]" />
                    </Field>
                    <Field label="Inicio del período">
                      <input aria-label="Inicio del período" type="date" value={localForm.periodStart} onChange={(event) => setLocalForm({ ...localForm, periodStart: event.target.value })} className="h-9 w-full rounded-lg border border-[#E4E2E0] bg-white px-3 text-sm font-medium text-[#1a1c1c]" />
                    </Field>
                    <Field label="Fin del período">
                      <input aria-label="Fin del período" type="date" value={localForm.periodEnd} onChange={(event) => setLocalForm({ ...localForm, periodEnd: event.target.value })} className="h-9 w-full rounded-lg border border-[#E4E2E0] bg-white px-3 text-sm font-medium text-[#1a1c1c]" />
                    </Field>
                  </div>
                  {issues.length > 0 && <ul className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-900">{issues.map((issue) => <li key={issue}>· {issue}</li>)}</ul>}
                </div>
              ) : (
                <dl className="grid grid-cols-2 gap-3 rounded-xl border border-[#E4E2E0] p-4 text-xs">
                  <Detail label="Tipo" value={membershipTypeLabel(preview.preview.tipo)} />
                  <Detail label="Concepto" value="Cuota de membresía" />
                  <Detail label="Período" value={periodLabel(preview.preview.inicio, preview.preview.fin)} />
                  <Detail label="Año" value={preview.preview.anio ? String(preview.preview.anio) : "No disponible"} />
                  <Detail label="Importe" value={amount} />
                  <Detail label="Moneda" value={preview.preview.moneda ?? "No disponible"} />
                </dl>
              )}

              <div className="rounded-xl border border-[#E4E2E0] bg-[#FDFBF8] p-4">
                <p className="text-[10px] font-bold uppercase tracking-wide text-[#827568]">Resumen de la obligación</p>
                <p className="mt-1 text-sm font-semibold text-[#1a1c1c]">
                  {isLocal && localForm
                    ? `${localForm.concept === "CUOTA" ? `Cuota ${localForm.quotaNumber || "—"}` : "Inscripción"} · ${localForm.year} · ${formatAmount(localForm.amount, localForm.currency)}`
                    : `${periodLabel(preview.preview.inicio, preview.preview.fin)} · ${amount}`}
                </p>
                <p className="mt-0.5 text-[11px] font-medium text-[#827568]">El registro no factura, no cobra y no renueva la membresía por sí mismo.</p>
              </div>

              {preview.preview.anticipada && !isLocal && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-900">
                  Es una cuota anticipada: la membresía ya tiene cuota hasta {formatDate(preview.preview.ultimaFin)}. No cambia el fin de membresía ni registra pago.
                </div>
              )}

              {!isLocal && !preview.preview.puede && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-900">
                  {preview.preview.motivo ?? "SIE no permite crear la siguiente cuota en este momento."}
                </div>
              )}

              <p className="text-[11px] leading-5 text-[#827568]">
                {isLocal
                  ? "La creación local valida concepto, período, moneda e importe. Repetir la misma clave de idempotencia no duplica la obligación."
                  : "Crear una cuota no la factura, no registra un pago, no emite comprobante y no renueva automáticamente la membresía. La fecha y el importe son determinados por SIE."}
              </p>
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
                {result.idempotent && <p className="mt-1 text-xs text-emerald-700">La obligación ya existía para esta clave; no se duplicó.</p>}
              </div>
              {result.syncStatus !== "SYNCED" && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-900">
                  <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                  <p>{result.syncMessage ?? "La cuota fue registrada, pero la actualización local quedó pendiente. Actualiza el detalle para reconciliarla."}</p>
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

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block"><span className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-[#827568]">{label}</span>{children}</label>;
}

function Detail({ label, value }: { label: string; value: string }) {
  return <div><dt className="text-[10px] font-bold uppercase tracking-wide text-[#827568]">{label}</dt><dd className="mt-0.5 font-semibold text-[#1a1c1c]">{value}</dd></div>;
}

function membershipTypeLabel(tipo: string | null): string {
  if (tipo === "A" || tipo === "Activo" || tipo === "ACTIVE") return "Asociado activo";
  if (tipo === "E" || tipo === "Estudiante" || tipo === "STUDENT") return "Asociado estudiante";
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
  if (amount == null || amount === "") return "No disponible";
  const value = Number(amount);
  return `${currency === "US$" ? "US$" : "S/"} ${Number.isFinite(value) ? value.toFixed(2) : amount}`;
}

function newIdempotencyKey(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  return `quota-${Date.now()}-${Math.random().toString(36).slice(2, 18)}`;
}
