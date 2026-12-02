"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, RefreshCcw, Send, Wallet, X } from "lucide-react";

interface PreviewConcept {
  label: string;
  amount: number;
}

interface Preview {
  fullName: string;
  email: string;
  membershipTypeLabel: string;
  concepts: PreviewConcept[];
  pendingAmount: number;
  currency: string;
}

interface Props {
  open: boolean;
  applicationId: number | null;
  onClose: () => void;
  onSent: () => void;
}

const money = (value: number, currency: string) =>
  new Intl.NumberFormat("es-PE", { style: "currency", currency: currency || "PEN" }).format(value);

export function SendNiubizPaymentModal({ open, applicationId, onClose, onSent }: Props) {
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!open || !applicationId) return;
    let cancelled = false;
    setLoading(true);
    setPreview(null);
    setError(null);
    setSending(false);
    void fetch(`/api/afiliaciones/expedientes/${applicationId}/enviar-pago-niubiz`, { cache: "no-store" })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok || !body.success) throw new Error(body.error || "No se pudo consultar el saldo pendiente.");
        if (!cancelled) setPreview(body.data as Preview);
      })
      .catch((loadError) => {
        if (!cancelled) setError(loadError instanceof Error ? loadError.message : "No se pudo consultar el saldo pendiente.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, applicationId, reloadKey]);

  const send = async () => {
    if (!applicationId || sending || !preview) return;
    setSending(true);
    setError(null);
    try {
      const response = await fetch(`/api/afiliaciones/expedientes/${applicationId}/enviar-pago-niubiz`, {
        method: "POST",
      });
      const body = await response.json();
      if (!response.ok || !body.success) throw new Error(body.error || "No se pudo enviar el correo de pago en línea Niubiz.");
      onSent();
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : "No se pudo enviar el correo de pago en línea Niubiz.");
    } finally {
      setSending(false);
    }
  };

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="send-niubiz-payment-title"
      className="fixed inset-0 z-[99999999] flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm animate-in fade-in duration-200"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !sending) onClose();
      }}
    >
      <div className="w-full max-w-md overflow-hidden rounded-[24px] bg-white shadow-2xl animate-in zoom-in-95 duration-300">
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-4">
          <div className="flex items-start gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-sky-100 bg-sky-50 text-sky-600">
              <Wallet size={22} strokeWidth={2.5} />
            </span>
            <div>
              <h2 id="send-niubiz-payment-title" className="text-lg font-black text-slate-800">
                Enviar método de pago Niubiz
              </h2>
              <p className="mt-1 text-xs font-medium leading-relaxed text-slate-500">
                Se enviará al postulante un correo electrónico con el enlace para realizar el pago de su incorporación mediante tarjeta o Yape.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={sending}
            aria-label="Cerrar"
            className="rounded-full p-1.5 text-slate-500 transition-colors hover:bg-slate-100 disabled:opacity-50"
          >
            <X size={18} />
          </button>
        </div>

        <div className="space-y-4 px-6 py-5">
          {loading && (
            <p className="flex items-center gap-2 text-xs font-semibold text-slate-400">
              <span className="h-3 w-3 animate-spin rounded-full border-2 border-sky-500 border-t-transparent" /> Consultando saldo pendiente...
            </p>
          )}

          {error && (
            <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-semibold leading-5 text-red-700">
              <AlertCircle size={15} className="mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {preview && !loading && (
            <>
              <dl className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
                <div className="flex justify-between gap-4">
                  <dt className="font-medium text-slate-500">Nombre del postulante</dt>
                  <dd className="text-right font-bold text-slate-800">{preview.fullName}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="font-medium text-slate-500">Correo electrónico</dt>
                  <dd className="break-all text-right font-bold text-slate-800">{preview.email}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="font-medium text-slate-500">Tipo de membresía</dt>
                  <dd className="text-right font-bold text-slate-800">{preview.membershipTypeLabel}</dd>
                </div>
              </dl>

              <div className="rounded-xl border border-sky-100 bg-sky-50/60 p-4">
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-sky-700">Saldo pendiente</p>
                <p className="mt-1 text-2xl font-black text-slate-800">{money(preview.pendingAmount, preview.currency)}</p>
                <ul className="mt-3 space-y-1.5 border-t border-sky-100 pt-3 text-xs text-slate-600">
                  {preview.concepts.map((concept) => (
                    <li key={concept.label} className="flex justify-between gap-4">
                      <span>{concept.label}</span>
                      <span className="font-semibold">{money(concept.amount, preview.currency)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}

          {error && !loading && (
            <button
              type="button"
              onClick={() => setReloadKey((value) => value + 1)}
              disabled={sending}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-slate-800 disabled:opacity-50"
            >
              <RefreshCcw size={13} /> Reintentar consulta
            </button>
          )}
        </div>

        <div className="flex gap-3 border-t border-slate-100 bg-slate-50 p-4">
          <button
            type="button"
            onClick={onClose}
            disabled={sending}
            className="flex-1 rounded-xl border border-slate-200 bg-white py-3 font-bold text-slate-600 transition-colors hover:bg-slate-100 disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => void send()}
            disabled={sending || loading || !preview}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-sky-600 py-3 font-bold text-white shadow-md transition-colors hover:bg-sky-700 disabled:opacity-50"
          >
            {sending ? (
              "Enviando..."
            ) : (
              <>
                <Send size={15} /> Enviar correo
              </>
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
