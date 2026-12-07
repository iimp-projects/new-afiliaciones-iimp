"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, X } from "lucide-react";
import { toast } from "sonner";
import type { TariffYearConfig } from "../Models/QuotaTariff";
import { TariffApiError, createTariffYear, updateTariffYear } from "../Services/quotaTariffApiClient";

type Props = {
  mode: "create" | "edit";
  initial?: Pick<TariffYearConfig, "year" | "activo" | "colaborador" | "estudiante" | "currency" | "updatedAt">;
  canWrite: boolean;
  onClose: () => void;
  onSaved: (config: TariffYearConfig) => void;
};

type Errors = Partial<Record<"year" | "activo" | "colaborador" | "estudiante" | "reason", string>>;

function validate(values: { year: string; activo: string; colaborador: string; estudiante: string; reason: string }, mode: "create" | "edit"): Errors {
  const errors: Errors = {};
  const year = Number(values.year);
  if (!Number.isInteger(year) || year < 1900 || year > 2100) errors.year = "El año debe estar entre 1900 y 2100.";
  const activo = Number(values.activo);
  if (!Number.isFinite(activo) || activo <= 0) errors.activo = "La tarifa del Activo debe ser mayor que cero.";
  const estudiante = Number(values.estudiante);
  if (!Number.isFinite(estudiante) || estudiante < 0) errors.estudiante = "La tarifa del Estudiante no puede ser negativa.";
  if (values.colaborador.trim() !== "") {
    const colaborador = Number(values.colaborador);
    if (!Number.isFinite(colaborador) || colaborador < 0) errors.colaborador = "La tarifa del colaborador no es válida.";
    else if (Number.isFinite(activo) && colaborador > activo) errors.colaborador = "No puede ser mayor que la tarifa del Activo.";
  }
  if (mode === "edit" && values.reason.trim().length < 3) errors.reason = "Indica el motivo de la modificación.";
  return errors;
}

export function TariffYearFormModal({ mode, initial, canWrite, onClose, onSaved }: Props) {
  const [mounted, setMounted] = useState(false);
  const [year, setYear] = useState(initial?.year ? String(initial.year) : String(new Date().getFullYear() + 1));
  const [activo, setActivo] = useState(initial?.activo ?? "");
  const [colaborador, setColaborador] = useState(initial?.colaborador ?? "");
  const [estudiante, setEstudiante] = useState(initial?.estudiante ?? "0");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setMounted(true);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const timer = window.setTimeout(() => closeRef.current?.focus(), 50);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.clearTimeout(timer);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose, saving]);

  if (!mounted) return null;

  const submit = async () => {
    const nextErrors = validate({ year, activo, colaborador, estudiante, reason }, mode);
    setErrors(nextErrors);
    setServerError(null);
    if (Object.keys(nextErrors).length > 0) return;
    if (!canWrite) {
      setServerError("La escritura de tarifas está deshabilitada en este entorno.");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        year: Number(year),
        activo: activo.trim(),
        colaborador: colaborador.trim() === "" ? null : colaborador.trim(),
        estudiante: estudiante.trim(),
        currency: "PEN" as const,
        reason: reason.trim() || undefined,
        expectedUpdatedAt: mode === "edit" ? initial?.updatedAt ?? undefined : undefined,
      };
      const saved = mode === "create" ? await createTariffYear(payload) : await updateTariffYear(Number(year), payload);
      toast.success(mode === "create" ? `Tarifa ${year} creada.` : `Tarifa ${year} actualizada.`);
      onSaved(saved);
      onClose();
    } catch (error) {
      const message = error instanceof TariffApiError ? error.message : "No se pudo guardar la tarifa.";
      setServerError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[270] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="tariff-form-title" className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[#E4E2E0] bg-white shadow-2xl">
        <header className="flex items-start justify-between gap-3 border-b border-[#E4E2E0] px-5 py-4">
          <div>
            <h2 id="tariff-form-title" className="text-lg font-semibold tracking-tight text-[#1a1c1c]">{mode === "create" ? "Nueva tarifa anual" : `Editar tarifa ${year}`}</h2>
            <p className="mt-0.5 text-xs font-medium text-[#5F5E5D]">Configura los importes anuales. Los cambios quedan en el historial de tarifas.</p>
          </div>
          <button ref={closeRef} type="button" onClick={onClose} disabled={saving} aria-label="Cerrar" className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"><X size={18} /></button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <div className="grid gap-4">
            <label className="block text-xs font-semibold text-[#5F5E5D]">
              Año
              <input value={year} onChange={(event) => setYear(event.target.value)} disabled={mode === "edit" || saving} inputMode="numeric" className="mt-1.5 h-10 w-full rounded-lg border border-[#E4E2E0] bg-white px-3 text-sm font-semibold text-[#1a1c1c] outline-none focus:border-[#C39254] disabled:bg-slate-50 disabled:text-slate-400" />
              {errors.year && <span className="mt-1 block text-[11px] font-semibold text-rose-600">{errors.year}</span>}
            </label>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-xs font-semibold text-[#5F5E5D]">
                Tarifa Activo
                <input value={activo} onChange={(event) => setActivo(event.target.value)} disabled={saving} inputMode="decimal" placeholder="150.00" className="mt-1.5 h-10 w-full rounded-lg border border-[#E4E2E0] bg-white px-3 text-sm font-semibold text-[#1a1c1c] outline-none focus:border-[#C39254]" />
                {errors.activo && <span className="mt-1 block text-[11px] font-semibold text-rose-600">{errors.activo}</span>}
              </label>
              <label className="block text-xs font-semibold text-[#5F5E5D]">
                Tarifa Colaborador
                <input value={colaborador} onChange={(event) => setColaborador(event.target.value)} disabled={saving} inputMode="decimal" placeholder="Opcional" className="mt-1.5 h-10 w-full rounded-lg border border-[#E4E2E0] bg-white px-3 text-sm font-semibold text-[#1a1c1c] outline-none focus:border-[#C39254]" />
                {errors.colaborador && <span className="mt-1 block text-[11px] font-semibold text-rose-600">{errors.colaborador}</span>}
              </label>
              <label className="block text-xs font-semibold text-[#5F5E5D]">
                Tarifa Estudiante
                <input value={estudiante} onChange={(event) => setEstudiante(event.target.value)} disabled={saving} inputMode="decimal" placeholder="0.00" className="mt-1.5 h-10 w-full rounded-lg border border-[#E4E2E0] bg-white px-3 text-sm font-semibold text-[#1a1c1c] outline-none focus:border-[#C39254]" />
                {errors.estudiante && <span className="mt-1 block text-[11px] font-semibold text-rose-600">{errors.estudiante}</span>}
              </label>
              <label className="block text-xs font-semibold text-[#5F5E5D]">
                Moneda
                <input value="S/ (PEN)" readOnly disabled className="mt-1.5 h-10 w-full rounded-lg border border-[#E4E2E0] bg-slate-50 px-3 text-sm font-semibold text-slate-500" />
              </label>
            </div>

            <label className="block text-xs font-semibold text-[#5F5E5D]">
              Motivo {mode === "edit" ? "de la modificación" : "(opcional)"}
              <textarea value={reason} onChange={(event) => setReason(event.target.value)} disabled={saving} rows={3} maxLength={250} className="mt-1.5 w-full rounded-lg border border-[#E4E2E0] bg-white px-3 py-2 text-sm font-medium text-[#1a1c1c] outline-none focus:border-[#C39254]" />
              {errors.reason && <span className="mt-1 block text-[11px] font-semibold text-rose-600">{errors.reason}</span>}
            </label>

            {serverError && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800">{serverError}</div>}
            <p className="text-[11px] leading-5 text-[#827568]">El colaborador vacío significa que el año no tiene tarifa de colaborador; no es una tarifa gratuita. El Estudiante en 0 es válido. Las tarifas EG se conservan solo como dato histórico inerte.</p>
          </div>
        </div>

        <footer className="flex items-center justify-end gap-2 border-t border-[#E4E2E0] bg-[#FDFBF8] px-5 py-3">
          <button type="button" onClick={onClose} disabled={saving} className="h-9 rounded-lg border border-[#E4E2E0] bg-white px-4 text-xs font-semibold text-[#5F5E5D] hover:bg-slate-50 disabled:opacity-40">Cancelar</button>
          <button type="button" onClick={() => void submit()} disabled={saving || !canWrite} className="inline-flex h-9 items-center gap-2 rounded-lg bg-[#7F561E] px-4 text-xs font-semibold text-white hover:bg-[#5F3E11] disabled:cursor-not-allowed disabled:opacity-40">
            {saving && <Loader2 size={14} className="animate-spin" />}
            {saving ? "Guardando..." : mode === "create" ? "Crear tarifa" : "Guardar cambios"}
          </button>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
