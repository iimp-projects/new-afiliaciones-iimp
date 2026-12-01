"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, Loader2, X } from "lucide-react";
import { createInstitutionalPersonLink } from "../Services/institutionalPersonLinkApi";
import {
  lookupInstitutionalPerson,
  type InstitutionalPersonLookupBusinessResult,
} from "../Services/institutionalPersonLookupApi";
import { InstitutionalPersonLookupResult } from "./InstitutionalPersonLookupResult";

export type InstitutionalPersonLinkDialogProps = {
  open: boolean;
  onClose: () => void;
  personId: number;
  documentType: string;
  documentNumber: string;
  onLinked: (status: "LINKED" | "ALREADY_LINKED") => void;
};

type LookupState =
  | { kind: "loading" }
  | { kind: "result"; result: InstitutionalPersonLookupBusinessResult }
  | { kind: "error"; message: string };

export function InstitutionalPersonLinkDialog({
  open,
  onClose,
  personId,
  documentType,
  documentNumber,
  onLinked,
}: InstitutionalPersonLinkDialogProps) {
  const [lookup, setLookup] = useState<LookupState>({ kind: "loading" });
  const [submitting, setSubmitting] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    requestRef.current = controller;
    setLookup({ kind: "loading" });
    setLinkError(null);
    setSubmitting(false);

    const lookupType = mapDocumentType(documentType);
    if (!lookupType) {
      setLookup({ kind: "error", message: "El tipo de documento no está soportado para la consulta institucional." });
      return () => controller.abort();
    }

    void lookupInstitutionalPerson(
      { tipoDocumento: lookupType, numeroDocumento: documentNumber },
      { signal: controller.signal },
    )
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.kind === "ERROR") {
          setLookup({ kind: "error", message: result.message });
          return;
        }
        setLookup({ kind: "result", result });
      })
      .catch((error) => {
        if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) return;
        setLookup({ kind: "error", message: "No fue posible verificar la identidad en SIE." });
      });

    return () => controller.abort();
  }, [open, documentType, documentNumber]);

  useEffect(() => {
    if (!open || typeof document === "undefined") return;
    const previous = document.activeElement as HTMLElement | null;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const timer = window.setTimeout(() => panelRef.current?.focus(), 0);
    return () => {
      window.clearTimeout(timer);
      document.body.style.overflow = originalOverflow;
      previous?.focus?.();
    };
  }, [open]);

  useEffect(() => () => { requestRef.current?.abort(); }, []);

  if (!open || typeof document === "undefined") return null;

  const result = lookup.kind === "result" ? lookup.result : null;
  const canConfirm = Boolean(result && result.kind === "FOUND" && evaluateInstitutionalPersonLink(result).allowed);

  const handleConfirm = async () => {
    if (!result || result.kind !== "FOUND" || !canConfirm || submitting) return;
    setSubmitting(true);
    setLinkError(null);
    try {
      const outcome = await createInstitutionalPersonLink(personId, result.person.codigo);
      if (outcome.kind === "OK") {
        onLinked(outcome.status);
        return;
      }
      setLinkError(outcome.message);
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;
      setLinkError("No fue posible completar la vinculación institucional.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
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

  return createPortal(
    <div role="presentation" className="fixed inset-0 z-[1000003] flex items-center justify-center bg-slate-900/55 p-3 backdrop-blur-[2px] sm:p-6">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="institutional-person-link-title"
        aria-describedby="institutional-person-link-description"
        onKeyDown={handleKeyDown}
        tabIndex={-1}
        className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl outline-none sm:max-h-[calc(100dvh-3rem)]"
      >
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-slate-100 px-5 py-4 sm:px-6">
          <div>
            <h2 id="institutional-person-link-title" className="text-lg font-black tracking-tight text-slate-800">
              Vincular con SIE
            </h2>
            <p id="institutional-person-link-description" className="mt-1 text-xs font-medium text-slate-500">
              Verificación de identidad institucional.
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar vinculación institucional" className="rounded-full p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-700">
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-6 sm:py-5">
          {lookup.kind === "loading" && (
            <div role="status" className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-5 text-sm font-medium text-slate-600">
              <Loader2 size={18} className="animate-spin text-[#9A6A1F]" aria-hidden="true" />
              Verificando la identidad en SIE...
            </div>
          )}

          {lookup.kind === "error" && (
            <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-900">
              <div className="flex gap-3">
                <AlertCircle size={18} className="mt-0.5 shrink-0 text-red-600" aria-hidden="true" />
                <div>
                  <h3 className="text-sm font-bold">No se pudo verificar la identidad</h3>
                  <p className="mt-1 text-sm leading-6">{lookup.message}</p>
                </div>
              </div>
            </div>
          )}

          {result && (
            <InstitutionalPersonLookupResult
              result={result}
              document={{ tipoDocumento: mapDocumentType(documentType) ?? "DNI", numeroDocumento: documentNumber }}
            />
          )}

          {result?.kind === "FOUND" && (
            <LinkDecision result={result} />
          )}

          {linkError && (
            <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              {linkError}
            </div>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/60 px-5 py-3 sm:px-6">
          <p className="text-xs font-medium text-slate-500">Solo vincula la identidad. No crea membresía.</p>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 transition hover:border-[#C5A059] hover:text-[#936B2E]">
              Cancelar
            </button>
            {canConfirm && (
              <button
                type="button"
                onClick={() => void handleConfirm()}
                disabled={submitting}
                className="h-9 rounded-xl bg-[#C5A059] px-3 text-xs font-bold text-white transition hover:bg-[#A67C00] disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
              >
                {submitting ? "Vinculando..." : "Confirmar vinculación"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function LinkDecision({ result }: { result: Extract<InstitutionalPersonLookupBusinessResult, { kind: "FOUND" }> }) {
  const decision = evaluateInstitutionalPersonLink(result);
  if (!decision.allowed) {
    return (
      <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900">
        <p className="font-bold">No es posible vincular esta identidad</p>
        <p className="mt-1">{decision.reason}</p>
      </div>
    );
  }
  return (
    <div className="mt-4 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm leading-6 text-sky-900">
      Se vinculará esta persona con su identidad institucional en SIE. Esta operación no crea una membresía ni modifica sus obligaciones financieras.
    </div>
  );
}

export function evaluateInstitutionalPersonLink(result: Extract<InstitutionalPersonLookupBusinessResult, { kind: "FOUND" }>): { allowed: boolean; reason: string } {
  const situation = result.situation;
  if (result.person.fallecido || result.person.dadoDeBaja) {
    return { allowed: false, reason: "La persona figura como fallecida o dada de baja." };
  }
  if (situation.clasificacionIngreso === "BLOQUEADO") {
    return { allowed: false, reason: "La situación institucional está bloqueada." };
  }
  if (situation.clasificacionIngreso === "REVISION_MANUAL") {
    return { allowed: false, reason: "La situación institucional requiere revisión manual." };
  }
  if (situation.bloqueos.length > 0) {
    return { allowed: false, reason: "Existen condiciones institucionales que requieren revisión." };
  }
  return { allowed: true, reason: "" };
}

function mapDocumentType(value: string): "DNI" | "CE" | "PASSPORT" | null {
  if (value === "DNI") return "DNI";
  if (value === "CE") return "CE";
  if (value === "PASSPORT") return "PASSPORT";
  return null;
}
