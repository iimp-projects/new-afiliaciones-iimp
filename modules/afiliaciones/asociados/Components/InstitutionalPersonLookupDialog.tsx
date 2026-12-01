"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, Loader2, Search, X } from "lucide-react";
import { AppSelect } from "@/modules/shared/Components/Form";
import {
  lookupInstitutionalPerson,
  type InstitutionalPersonLookupBusinessResult,
} from "../Services/institutionalPersonLookupApi";
import {
  canSubmitInstitutionalPersonLookup,
  createInitialInstitutionalPersonLookupState,
  InstitutionalPersonLookupController,
} from "../Services/institutionalPersonLookupController";
import {
  cooldownSecondsFromError,
  DOCUMENT_TYPE_OPTIONS,
  presentLookupError,
  shouldShowCorrelationId,
} from "../Services/institutionalPersonLookupPresentation";
import { InstitutionalPersonLookupResult } from "./InstitutionalPersonLookupResult";

export type InstitutionalPersonLookupDialogProps = {
  open: boolean;
  onClose: () => void;
  /** Hook para el futuro flujo Crear asociado. No persiste ni ejecuta acciones. */
  onResult?: (result: InstitutionalPersonLookupBusinessResult) => void;
};

const INPUT_CLASS =
  "h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-[#b48a37] focus:ring-2 focus:ring-[#b48a37]/10 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400";

const DOCUMENT_HINTS = {
  DNI: "8 dígitos.",
  CE: "Conserva ceros y guiones.",
  PASSPORT: "Tal como figura en el pasaporte.",
} as const;

export function InstitutionalPersonLookupDialog({
  open,
  onClose,
  onResult,
}: InstitutionalPersonLookupDialogProps) {
  const [state, setState] = useState(createInitialInstitutionalPersonLookupState);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [controller] = useState(
    () => new InstitutionalPersonLookupController(lookupInstitutionalPerson, setState),
  );
  const fieldHelpId = useId();

  useEffect(() => {
    if (open) controller.open();
    else controller.close();
  }, [open, controller]);

  useEffect(() => () => controller.dispose(), [controller]);

  useEffect(() => {
    if (!open || typeof document === "undefined") return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => {
      window.clearTimeout(timer);
      document.body.style.overflow = originalOverflow;
      previousFocus?.focus?.();
    };
  }, [open]);

  useEffect(() => {
    if (!state.error) return;
    setCooldownSeconds(cooldownSecondsFromError(state.error));
  }, [state.error]);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setTimeout(() => {
      setCooldownSeconds((current) => Math.max(0, current - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [cooldownSeconds]);

  const handleClose = () => {
    controller.close();
    onClose();
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmitInstitutionalPersonLookup(state, cooldownSeconds)) return;
    const result = await controller.submit();
    if (result) onResult?.(result);
  };

  const handleNewLookup = () => {
    controller.reset();
    inputRef.current?.focus();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      handleClose();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = panelRef.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
    );
    if (!focusable || focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  if (!open || typeof document === "undefined") return null;

  const disabled = !canSubmitInstitutionalPersonLookup(state, cooldownSeconds);
  const loading = state.status === "loading";

  return createPortal(
    <div
      role="presentation"
      className="fixed inset-0 z-[1000002] flex items-center justify-center bg-slate-900/55 p-3 backdrop-blur-[2px] sm:p-6"
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="institutional-person-lookup-title"
        aria-describedby="institutional-person-lookup-description"
        onKeyDown={handleKeyDown}
        className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl sm:max-h-[calc(100dvh-3rem)]"
      >
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-slate-100 px-5 py-4 sm:px-6">
          <div>
            <h2 id="institutional-person-lookup-title" className="text-lg font-black tracking-tight text-slate-800">
              Consultar persona
            </h2>
            <p id="institutional-person-lookup-description" className="mt-1 text-xs font-medium text-slate-500">
              Maestro institucional de personas del IIMP.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Cerrar consulta de persona"
            className="rounded-full p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <form onSubmit={handleSubmit} noValidate className="border-b border-slate-100 px-5 py-4 sm:px-6">
            <div className="grid gap-3 sm:grid-cols-[170px_minmax(0,1fr)_auto] sm:items-end">
              <div className="grid gap-1.5">
                <span className="text-sm font-semibold text-slate-700">Tipo de documento</span>
                <AppSelect
                  value={state.documentType}
                  options={[...DOCUMENT_TYPE_OPTIONS]}
                  onChange={(value) => controller.setDocumentType(value)}
                  disabled={loading}
                  aria-label="Tipo de documento"
                />
              </div>
              <label className="grid gap-1.5 text-sm font-semibold text-slate-700">
                <span>Número de documento</span>
                <input
                  ref={inputRef}
                  value={state.documentNumber}
                  onChange={(event) => controller.setDocumentNumber(event.target.value)}
                  maxLength={15}
                  autoComplete="off"
                  spellCheck={false}
                  inputMode="text"
                  disabled={loading}
                  aria-invalid={Boolean(state.fieldError)}
                  aria-describedby={fieldHelpId}
                  placeholder="Ingresa el documento exacto"
                  className={`${INPUT_CLASS} ${state.fieldError ? "border-red-300 focus:border-red-400 focus:ring-red-100" : ""}`}
                />
              </label>
              <button
                type="submit"
                disabled={disabled}
                title={cooldownSeconds > 0 ? `Espera ${cooldownSeconds} s antes de reintentar` : undefined}
                className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#C5A059] px-4 text-sm font-bold text-white transition hover:bg-[#A67C00] disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 sm:w-auto"
              >
                {loading ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Search size={15} aria-hidden="true" />}
                {loading ? "Consultando..." : "Consultar"}
              </button>
            </div>
            <p
              id={fieldHelpId}
              className={state.fieldError ? "mt-1.5 text-xs font-semibold text-red-600" : "mt-1.5 text-[11px] font-medium text-slate-500"}
            >
              {state.fieldError ?? DOCUMENT_HINTS[state.documentType]}
            </p>
            {cooldownSeconds > 0 && (
              <p role="status" className="mt-2 text-[11px] font-semibold text-amber-700">
                Puedes reintentar en {cooldownSeconds} s.
              </p>
            )}
          </form>

          <div className="px-5 py-4 sm:px-6 sm:py-5">
            {state.status === "idle" && !state.result && !state.error && (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-5 text-sm leading-6 text-slate-500">
                Busca una persona por documento para consultar su identificación y situación institucional en SIE.
              </div>
            )}

            {loading && (
              <div role="status" className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-5 text-sm font-medium text-slate-600">
                <Loader2 size={18} className="animate-spin text-[#9A6A1F]" aria-hidden="true" />
                Consultando el maestro institucional de SIE...
              </div>
            )}

            {state.status === "result" && state.result && (
              <InstitutionalPersonLookupResult
                result={state.result}
                document={{ tipoDocumento: state.documentType, numeroDocumento: state.documentNumber }}
              />
            )}

            {state.status === "error" && state.error && (
              <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-900">
                <div className="flex gap-3">
                  <AlertCircle size={18} className="mt-0.5 shrink-0 text-red-600" aria-hidden="true" />
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold">No se pudo completar la consulta</h3>
                    <p className="mt-1 text-sm leading-6">{presentLookupError(state.error)}</p>
                    {shouldShowCorrelationId(state.error) && (
                      <p className="mt-2 text-[11px] leading-5 text-red-700">
                        Referencia de soporte: <span className="font-mono">{state.error.correlationId}</span>
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/60 px-5 py-3 sm:px-6">
          <p className="text-xs font-medium text-slate-500">Consulta de solo lectura.</p>
          <div className="flex items-center gap-2">
            {(state.result || state.error) && (
              <button
                type="button"
                onClick={handleNewLookup}
                className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 transition hover:border-[#C5A059] hover:text-[#936B2E]"
              >
                Nueva consulta
              </button>
            )}
            <button
              type="button"
              onClick={handleClose}
              className="h-9 rounded-xl bg-slate-800 px-3 text-xs font-bold text-white transition hover:bg-slate-700"
            >
              Cerrar
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
