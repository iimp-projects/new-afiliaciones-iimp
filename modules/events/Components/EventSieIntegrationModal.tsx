"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Cloud, Copy, LoaderCircle, Pencil, RefreshCw, X } from "lucide-react";
import type { QuotaHistoryRow } from "@/modules/afiliaciones/quotas/Models/QuotaAdmin";
import type { AssociateIntegrationDetail } from "@/modules/afiliaciones/associates-integration/Components/associateIntegration.types";
import { EventSieCorrectionModal } from "./EventSieCorrectionModal";

type TabKey = "payload" | "resultado" | "respuesta";

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: "payload", label: "Payload SIE" },
  { key: "resultado", label: "Resultado SIE" },
  { key: "respuesta", label: "Respuesta API" },
];

const STATUS_LABELS: Record<string, string> = {
  PENDING: "Pendiente",
  PROCESSING: "Procesando",
  SYNCED: "Sincronizado",
  RETRYABLE: "Reintento disponible",
  FAILED: "Requiere revisión",
};

const STATUS_TONES: Record<string, string> = {
  PENDING: "border-sky-200 bg-sky-50 text-sky-700",
  PROCESSING: "border-indigo-200 bg-indigo-50 text-indigo-700",
  SYNCED: "border-emerald-200 bg-emerald-50 text-emerald-700",
  RETRYABLE: "border-amber-200 bg-amber-50 text-amber-800",
  FAILED: "border-rose-200 bg-rose-50 text-rose-700",
};

function formatDateTime(value?: string | null): string {
  if (!value) return "No disponible";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "No disponible";
  return new Intl.DateTimeFormat("es-PE", { dateStyle: "short", timeStyle: "short", timeZone: "America/Lima" }).format(date);
}

async function copyText(value: string) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(value);
  const textarea = document.createElement("textarea");
  textarea.value = value;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  document.body.removeChild(textarea);
  if (!copied) throw new Error("COPY_FAILED");
}

function Field({ label, value }: { label: string; value: unknown }) {
  const empty = value === null || value === undefined || value === "";
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-medium text-slate-400">{label}</dt>
      <dd className={`mt-1 break-words text-sm ${empty ? "italic text-slate-400" : "text-slate-800"}`}>{empty ? "No disponible" : String(value)}</dd>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  return <span className={`inline-flex whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-normal ${STATUS_TONES[status] ?? "border-slate-200 bg-slate-50 text-slate-600"}`}>{STATUS_LABELS[status] ?? status}</span>;
}

function summaryFor(detail: AssociateIntegrationDetail): { title: string; description: string; tone: string } {
  if (detail.status === "SYNCED") return { title: "Sincronización completada", description: "SIE aceptó la inscripción y se guardó su resultado externo.", tone: "border-emerald-200 bg-emerald-50 text-emerald-900" };
  if (detail.status === "RETRYABLE") return { title: "Reintento disponible", description: "El envío no se completó y la integración quedó habilitada para un reenvío controlado.", tone: "border-amber-200 bg-amber-50 text-amber-900" };
  if (detail.status === "FAILED") return { title: "Requiere revisión", description: "La integración falló antes del envío o requiere revisión administrativa.", tone: "border-rose-200 bg-rose-50 text-rose-900" };
  if (detail.status === "PROCESSING") return { title: "Envío en preparación", description: "La integración fue reclamada para sincronización; el resultado aparecerá al finalizar.", tone: "border-sky-200 bg-sky-50 text-sky-900" };
  return { title: "Pendiente de envío", description: "La integración todavía no ha iniciado el proceso de sincronización.", tone: "border-amber-200 bg-amber-50 text-amber-900" };
}

export function EventSieIntegrationModal({ row, canRetry, onClose }: { row: QuotaHistoryRow | null; canRetry: boolean; onClose: () => void }) {
  const [mounted, setMounted] = useState(false);
  const [activeTab, setActiveTab] = useState<TabKey>("payload");
  const [detail, setDetail] = useState<AssociateIntegrationDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [copyState, setCopyState] = useState<"idle" | "copied" | "error">("idle");
  const [resendOpen, setResendOpen] = useState(false);
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryMessage, setRetryMessage] = useState("");
  const [retryError, setRetryError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => { setMounted(true); }, []);

  useEffect(() => {
    if (!row) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape" && !retrying) onClose(); };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [row, retrying, onClose]);

  useEffect(() => {
    if (!row) return;
    setActiveTab("payload");
    setCopyState("idle");
    setRetryMessage("");
    setRetryError("");
    setResendOpen(false);
    setCorrectionOpen(false);
    if (!row.personId) {
      setDetail(null);
      setError("Esta inscripción no tiene un participante vinculado para consultar SIE.");
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setDetail(null);
    setError("");
    setLoading(true);
    void (async () => {
      try {
        const query = row.year != null ? `?year=${row.year}` : "";
        const response = await fetch(`/api/afiliaciones/eventos/inscripciones/sie/${row.personId}${query}`, { signal: controller.signal, cache: "no-store" });
        const body = (await response.json()) as { success: boolean; data?: AssociateIntegrationDetail | null; message?: string };
        if (!response.ok || !body.success) throw new Error(body.message ?? "No fue posible consultar la integración SIE.");
        if (!controller.signal.aborted) setDetail(body.data ?? null);
      } catch (cause) {
        if (!controller.signal.aborted) {
          setDetail(null);
          setError(cause instanceof Error ? cause.message : "No fue posible consultar la integración SIE.");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [row, reloadKey]);

  if (!mounted || !row) return null;

  const latestAttempt = detail?.attemptHistory?.[0] ?? null;
  const displayCode = row.institutionalCode ?? (detail?.result.externalAssociateCode != null ? String(detail.result.externalAssociateCode) : null);
  const payloadJson = detail ? JSON.stringify(detail.sanitizedPayloadPreview, null, 2) : "";
  const apiResponse = detail ? {
    httpStatus: latestAttempt?.httpStatus ?? detail.error.httpStatus ?? null,
    result: latestAttempt?.result ?? detail.status,
    message: detail.result.externalMessage ?? latestAttempt?.message ?? detail.error.message ?? null,
    errorCode: latestAttempt?.errorCode ?? detail.error.code ?? null,
    errorIdentifier: latestAttempt?.errorIdentifier ?? detail.error.identifier ?? null,
    response: detail.result,
    error: detail.error,
  } : null;
  const responseJson = apiResponse ? JSON.stringify(apiResponse, null, 2) : "";
  const canResend = Boolean(canRetry && detail && detail.status === "RETRYABLE" && !retrying);
  const resendHelp = !detail
    ? "No hay una integración SIE para reenviar."
    : detail.status === "SYNCED"
      ? "La integración ya está sincronizada; el reenvío está bloqueado para evitar duplicados."
      : detail.status === "FAILED"
        ? "Corrige los datos y reconstruye el payload antes de reenviar."
        : detail.status !== "RETRYABLE"
          ? "Solo se puede reenviar una integración en estado Reintento disponible."
          : !canRetry
            ? "No tienes permiso para reenviar payloads a SIE."
            : "Muestra el payload y confirma el reenvío.";
  const canCorrect = Boolean(canRetry && detail?.canCorrect);

  const retry = async () => {
    if (!detail || retrying) return;
    setRetrying(true);
    setRetryError("");
    setRetryMessage("");
    try {
      const response = await fetch(`/api/afiliaciones/eventos/inscripciones/sie/retry/${detail.integrationId}`, { method: "POST" });
      const body = (await response.json()) as { success: boolean; message?: string; data?: { status?: string } | null };
      if (!response.ok || !body.success) throw new Error(body.message ?? "No fue posible reenviar el payload a SIE.");
      setResendOpen(false);
      setRetryMessage(body.data?.status === "SYNCED" ? "Payload reenviado y sincronizado correctamente en SIE." : "Payload reenviado. El estado de la integración fue actualizado.");
      setReloadKey((current) => current + 1);
    } catch (cause) {
      setRetryError(cause instanceof Error ? cause.message : "No fue posible reenviar el payload a SIE.");
    } finally {
      setRetrying(false);
    }
  };

  return createPortal(
    <>
      <div className="fixed inset-0 z-[280] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]" onMouseDown={(event) => { if (event.target === event.currentTarget && !retrying) onClose(); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="event-sie-title" className="flex h-[82vh] max-h-[780px] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
          <header className="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-5">
            <div className="flex min-w-0 items-start gap-3">
              <span className="mt-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#fdfaf5] text-[#a67c00]"><Cloud size={20} strokeWidth={2.25} /></span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 id="event-sie-title" className="truncate text-xl font-semibold tracking-tight text-slate-800">Integración SIE</h2>
                  {detail ? <StatusBadge status={detail.status} /> : null}
                </div>
                <p className="mt-1 truncate text-xs font-medium text-slate-500">{row.personName ?? "Sin nombre"} · {displayCode ?? "Sin código"} · Año {row.year}</p>
                {detail ? <p className="mt-1 text-[11px] font-medium text-slate-400">Expediente {detail.applicationCode} · Integración #{detail.integrationId}</p> : null}
              </div>
            </div>
            <button type="button" onClick={onClose} disabled={retrying} aria-label="Cerrar integración SIE" className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"><X size={20} /></button>
          </header>

          <div role="tablist" aria-label="Secciones de integración SIE" className="flex gap-1 overflow-x-auto border-b border-slate-200 bg-slate-50/70 px-4">
            {TABS.map((tab) => <button key={tab.key} type="button" role="tab" id={`event-sie-tab-${tab.key}`} aria-controls={`event-sie-panel-${tab.key}`} aria-selected={activeTab === tab.key} onClick={() => { setActiveTab(tab.key); setCopyState("idle"); }} className={`whitespace-nowrap border-b-2 px-3 py-3 text-xs font-medium transition-colors ${activeTab === tab.key ? "border-[#C5A059] text-[#a67c00]" : "border-transparent text-slate-500 hover:text-slate-700"}`}>{tab.label}</button>)}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto bg-slate-50/50 px-6 py-5">
            {retryMessage ? <p role="status" className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-medium text-emerald-800">{retryMessage}</p> : null}
            {retryError ? <p role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-medium text-rose-800">{retryError}</p> : null}
            {loading ? (
              <div className="grid min-h-64 place-items-center"><LoaderCircle className="animate-spin text-[#C5A059]" /></div>
            ) : error ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"><p>{error}</p><button type="button" onClick={() => setReloadKey((current) => current + 1)} className="mt-2 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50">Reintentar carga</button></div>
            ) : !detail ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-white p-6 text-center"><p className="text-sm font-medium text-slate-700">No se encontró una integración SIE registrada para esta inscripción.</p><p className="mt-1 text-xs text-slate-500">Solo las inscripciones con pago/expediente local tienen payload SIE disponible.</p><button type="button" onClick={() => setReloadKey((current) => current + 1)} className="mt-3 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50">Recargar</button></div>
            ) : (
              <>
                <div role="tabpanel" id="event-sie-panel-payload" aria-labelledby="event-sie-tab-payload" hidden={activeTab !== "payload"}>
                  <div className="mb-3 flex items-center justify-between gap-3">
                    <p className="text-xs text-slate-500">Payload enviado a SIE (datos redactados).</p>
                    <button type="button" onClick={() => void copyText(payloadJson).then(() => setCopyState("copied")).catch(() => setCopyState("error"))} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50">{copyState === "copied" ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}{copyState === "copied" ? "Copiado" : "Copiar JSON"}</button>
                  </div>
                  <pre className="overflow-auto rounded-xl bg-slate-900 p-4 text-xs leading-5 text-slate-100">{payloadJson}</pre>
                </div>

                <div role="tabpanel" id="event-sie-panel-resultado" aria-labelledby="event-sie-tab-resultado" hidden={activeTab !== "resultado"} className="space-y-4">
                  {(() => { const summary = summaryFor(detail); return <section className={`rounded-xl border p-4 ${summary.tone}`}><h3 className="font-semibold">{summary.title}</h3><p className="mt-1 text-sm leading-6">{summary.description}</p></section>; })()}
                  <section className="rounded-xl border border-slate-200 bg-white p-5">
                    <dl className="grid gap-4 sm:grid-cols-2">
                      <Field label="Estado de integración" value={STATUS_LABELS[detail.status] ?? detail.status} />
                      <Field label="Expediente" value={detail.applicationCode} />
                      <Field label="Intentos" value={detail.attempts} />
                      {detail.lastAttemptAt ? <Field label="Último intento" value={formatDateTime(detail.lastAttemptAt)} /> : null}
                      {detail.syncedAt ? <Field label="Fecha de sincronización" value={formatDateTime(detail.syncedAt)} /> : null}
                      {(latestAttempt?.httpStatus ?? detail.error.httpStatus) != null ? <Field label="HTTP" value={latestAttempt?.httpStatus ?? detail.error.httpStatus} /> : null}
                      {detail.result.externalAssociateCode != null ? <Field label="Código asociado SIE" value={detail.result.externalAssociateCode} /> : null}
                      {detail.result.voucher != null ? <Field label="Voucher" value={detail.result.voucher} /> : null}
                      {detail.result.externalMessage ? <Field label="Mensaje SIE" value={detail.result.externalMessage} /> : null}
                      {(detail.error.code ?? latestAttempt?.errorCode) ? <Field label="Código de error" value={detail.error.code ?? latestAttempt?.errorCode} /> : null}
                      {(detail.error.message ?? latestAttempt?.message) ? <Field label="Mensaje de error" value={detail.error.message ?? latestAttempt?.message} /> : null}
                      {(detail.error.identifier ?? latestAttempt?.errorIdentifier) ? <Field label="Identificador de error" value={detail.error.identifier ?? latestAttempt?.errorIdentifier} /> : null}
                    </dl>
                    {detail.result.cuotas?.length ? (
                      <div className="mt-5 border-t border-slate-100 pt-4">
                        <p className="text-[11px] font-semibold uppercase tracking-widest text-slate-400">Cuotas devueltas por SIE</p>
                        <ul className="mt-2 space-y-1.5 text-sm text-slate-700">{detail.result.cuotas.map((quota, index) => <li key={`${quota.concepto}-${quota.anno}-${index}`} className="rounded-lg bg-slate-50 px-3 py-2">{quota.concepto} · Año {quota.anno} · {quota.moneda} {quota.monto}</li>)}</ul>
                      </div>
                    ) : null}
                    {detail.attemptHistory?.length ? (
                      <div className="mt-5 border-t border-slate-100 pt-4">
                        <p className="text-[11px] font-semibold uppercase tracking-widest text-slate-400">Historial de intentos</p>
                        <ol className="mt-2 space-y-2">{detail.attemptHistory.map((attempt) => <li key={attempt.attemptNumber} className="rounded-lg border border-slate-100 px-3 py-2 text-xs text-slate-600"><span className="font-semibold text-slate-800">Intento #{attempt.attemptNumber}</span> · {attempt.result ?? "En curso"} · HTTP {attempt.httpStatus ?? "No disponible"} · {formatDateTime(attempt.finishedAt ?? attempt.startedAt)}{attempt.message ? <p className="mt-1">{attempt.message}</p> : null}</li>)}</ol>
                      </div>
                    ) : null}
                    {detail.correctionHistory?.length ? (
                      <div className="mt-5 border-t border-slate-100 pt-4">
                        <p className="text-[11px] font-semibold uppercase tracking-widest text-slate-400">Historial de correcciones</p>
                        <ol className="mt-2 space-y-2">
                          {detail.correctionHistory.map((entry) => (
                            <li key={entry.id} className="rounded-lg border border-slate-100 px-3 py-2 text-xs text-slate-600">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                <span className="font-semibold text-slate-800">{formatDateTime(entry.createdAt)}</span>
                                <span>{entry.userName ?? "Usuario"}</span>
                              </div>
                              {entry.reason ? <p className="mt-1 text-slate-700">Motivo: {entry.reason}</p> : null}
                              {entry.changes.length ? <ul className="mt-1.5 space-y-1">{entry.changes.map((change, index) => <li key={`${entry.id}-${change.field}-${index}`} className="text-slate-500">{change.label}: <span className="text-slate-700">{change.oldValue ?? "—"}</span> → <span className="text-slate-800">{change.newValue ?? "—"}</span></li>)}</ul> : null}
                            </li>
                          ))}
                        </ol>
                      </div>
                    ) : null}
                  </section>
                </div>

                <div role="tabpanel" id="event-sie-panel-respuesta" aria-labelledby="event-sie-tab-respuesta" hidden={activeTab !== "respuesta"}>
                  {detail.attemptHistory?.length || detail.status === "SYNCED" ? (
                    <>
                      <div className="mb-3 flex items-center justify-between gap-3">
                        <p className="text-xs text-slate-500">Respuesta persistida de la API SIE para el último intento.</p>
                        <button type="button" onClick={() => void copyText(responseJson).then(() => setCopyState("copied")).catch(() => setCopyState("error"))} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50">{copyState === "copied" ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}{copyState === "copied" ? "Copiado" : "Copiar JSON"}</button>
                      </div>
                      <pre className="overflow-auto rounded-xl bg-slate-900 p-4 text-xs leading-5 text-slate-100">{responseJson}</pre>
                    </>
                  ) : (
                    <div className="rounded-xl border border-dashed border-slate-200 bg-white p-6 text-center text-sm text-slate-500">Sin respuesta persistida (aún no se ha enviado a SIE).</div>
                  )}
                </div>
              </>
            )}
          </div>

          <footer className="flex items-center justify-between gap-3 border-t border-slate-100 bg-white px-6 py-3.5">
            <span className="min-w-0 truncate text-xs text-slate-400">{detail ? `Actualizado: ${formatDateTime(detail.updatedAt)}` : "Integración SIE"}</span>
            <div className="flex shrink-0 items-center gap-2">
              {canCorrect ? <button type="button" onClick={() => { setRetryError(""); setCorrectionOpen(true); }} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#C5A059] bg-white px-4 text-xs font-semibold text-[#a67c00] transition hover:bg-[#fdfaf5]"><Pencil size={14} />Corregir datos</button> : null}
              <button type="button" disabled={!canResend} title={resendHelp} onClick={() => { setRetryError(""); setResendOpen(true); }} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#C5A059] px-4 text-xs font-semibold text-white transition hover:bg-[#a67c00] disabled:cursor-not-allowed disabled:opacity-45"><RefreshCw size={14} />Reenviar payload</button>
              <button type="button" onClick={onClose} disabled={retrying} className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-40">Cerrar</button>
            </div>
          </footer>
        </section>
      </div>

      {correctionOpen && detail ? (
        <EventSieCorrectionModal
          integrationId={detail.integrationId}
          onClose={() => setCorrectionOpen(false)}
          onSaved={() => {
            setCorrectionOpen(false);
            setRetryMessage("Datos corregidos y payload reconstruido. Ahora puedes reenviar el payload a SIE.");
            setReloadKey((current) => current + 1);
          }}
        />
      ) : null}

      {resendOpen && detail ? (
        <div className="fixed inset-0 z-[290] grid place-items-center bg-slate-950/60 p-4" role="dialog" aria-modal="true" aria-labelledby="event-sie-resend-title">
          <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <header className="border-b border-slate-100 px-5 py-4"><h3 id="event-sie-resend-title" className="font-semibold text-slate-800">Reenviar payload a SIE</h3><p className="mt-1 text-xs text-slate-500">Revisa el payload que se enviará. Al confirmar se ejecuta la reconciliación y el reenvío controlado.</p></header>
            <div className="min-h-0 flex-1 overflow-y-auto p-5"><pre className="overflow-auto rounded-xl bg-slate-900 p-4 text-xs leading-5 text-slate-100">{payloadJson}</pre>{retryError ? <p className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{retryError}</p> : null}</div>
            <footer className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3.5">
              <button type="button" disabled={retrying} onClick={() => setResendOpen(false)} className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40">Cancelar</button>
              <button type="button" disabled={retrying} onClick={() => void retry()} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#C5A059] px-4 text-xs font-semibold text-white hover:bg-[#a67c00] disabled:opacity-50">{retrying ? <LoaderCircle size={14} className="animate-spin" /> : <RefreshCw size={14} />}{retrying ? "Reenviando..." : "Reenviar ahora"}</button>
            </footer>
          </div>
        </div>
      ) : null}
    </>,
    document.body,
  );
}
