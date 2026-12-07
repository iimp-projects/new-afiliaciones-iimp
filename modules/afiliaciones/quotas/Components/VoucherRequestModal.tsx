"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock, Loader2, Receipt, RefreshCcw, X } from "lucide-react";
import BillingDataSection, { type BillingDataValue } from "@/modules/afiliaciones/payments/Components/BillingDataSection";
import { billingDataSchema } from "@/modules/afiliaciones/payments/DTOs/billing.schema";
import { toBillingDocumentType, toVoucherBilling } from "../Utils/voucherBilling";

const EMPTY_BILLING: BillingDataValue = { tipoDocumento: "DNI", numeroDocumento: "", razonSocial: "", direccionFiscal: "", responsable: "", emailFacturacion: "" };

type Selection = { concepto: "INSCRIPCION" | "CUOTA"; anno: number; moneda: string; monto: number };
type VoucherRequestView = {
  id: number;
  status: string;
  operationNumber: string;
  voucher: number | null;
  totalAmount: string;
  currency: string;
  createdAt: string;
  lastErrorMessage: string | null;
  services: Array<{ concepto: string; anno: number }>;
};
type PreviewData = {
  identity: { personId: number; fullName: string; institutionalCode: string | null; documentType: string; documentNumber: string; email: string | null; address: string | null; membershipType: "A" | "E" };
  pending: Selection[];
  activeRequest: { id: number; status: string; operationNumber: string; voucher: number | null } | null;
  blocked: boolean;
  requests: VoucherRequestView[];
};

const PAYMENT_TYPES = [
  { value: 1, label: "Transferencia" },
  { value: 2, label: "Efectivo" },
  { value: 3, label: "POS" },
  { value: 4, label: "Yape / Plin" },
];

const STATUS_LABEL: Record<string, { label: string; tone: string }> = {
  PENDING: { label: "Pendiente", tone: "bg-amber-50 text-amber-700" },
  PROCESSING: { label: "Procesando", tone: "bg-sky-50 text-sky-700" },
  GENERATED: { label: "Pendiente de facturación", tone: "bg-violet-50 text-violet-700" },
  RETRYABLE: { label: "Reintentable", tone: "bg-sky-50 text-sky-700" },
  UNCERTAIN: { label: "Resultado incierto", tone: "bg-rose-50 text-rose-700" },
  FAILED: { label: "Error", tone: "bg-rose-50 text-rose-700" },
  RECONCILED: { label: "Facturado", tone: "bg-blue-50 text-blue-700" },
  CANCELLED: { label: "Cancelada", tone: "bg-slate-100 text-slate-600" },
};

export function VoucherRequestModal({ personId, onClose, onChanged }: { personId: number; onClose: () => void; onChanged?: () => void }) {
  const [data, setData] = useState<PreviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tipoPago, setTipoPago] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<string>("");
  const [billingData, setBillingData] = useState<BillingDataValue>(EMPTY_BILLING);
  const billingValid = billingDataSchema.safeParse(billingData).success;
  const boletaMatchesApplicant = billingData.tipoDocumento === "RUC" || billingData.numeroDocumento === (data?.identity.documentNumber ?? "");
  const billingReady = billingValid && boletaMatchesApplicant;

  const key = useCallback((item: { concepto: string; anno: number }) => `${item.concepto}|${item.anno}`, []);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/afiliaciones/quotas/associates/${personId}/voucher`, { signal, cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.message ?? "No se pudo cargar el estado del voucher.");
      setData(body.data as PreviewData);
      setSelected(new Set((body.data.pending as Selection[]).map((item) => key(item))));
      const identity = body.data.identity as PreviewData["identity"];
      setBillingData({
        tipoDocumento: toBillingDocumentType(identity.documentType),
        numeroDocumento: identity.documentNumber,
        razonSocial: identity.fullName,
        direccionFiscal: identity.address ?? "",
        responsable: identity.fullName,
        emailFacturacion: identity.email ?? "",
      });
    } catch (cause) {
      if ((cause as Error)?.name !== "AbortError") setError(cause instanceof Error ? cause.message : "No se pudo cargar el estado del voucher.");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [personId, key]);

  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [load]);

  const selectedLines = useMemo(() => (data?.pending ?? []).filter((item) => selected.has(key(item))), [data, selected, key]);
  const total = selectedLines.reduce((acc, item) => acc + Math.round(item.monto * 100), 0) / 100;

  const submit = async () => {
    if (selectedLines.length === 0) { setError("Seleccione al menos una cuota pendiente."); return; }
    setSubmitting(true);
    setError("");
    setResult("");
    try {
      const response = await fetch(`/api/afiliaciones/quotas/associates/${personId}/voucher`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tipoPago, selection: selectedLines.map((item) => ({ concepto: item.concepto, anno: item.anno })), billing: toVoucherBilling(billingData) }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.message ?? "No se pudo generar el voucher.");
      const outcome = body.data?.outcome as string;
      const voucher = body.data?.request?.voucher as number | null;
      setResult(outcome === "GENERATED" ? `Voucher ${voucher ?? ""} generado. La cuota queda pendiente de facturación.` : "La solicitud quedó registrada y pendiente de reconciliación con SIE.");
      onChanged?.();
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo generar el voucher.");
    } finally {
      setSubmitting(false);
    }
  };

  const reconcile = async (requestId: number, action: "reconcile" | "retry") => {
    setError("");
    try {
      const response = await fetch(`/api/afiliaciones/quotas/associates/${personId}/voucher/${requestId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.message ?? "No se pudo reconciliar.");
      await load();
      onChanged?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo reconciliar.");
    }
  };

  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center bg-slate-950/40 p-0 backdrop-blur-sm sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label="Solicitar voucher">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl">
        <header className="flex items-center justify-between border-b border-[#EDEAE4] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#FDFBF8] text-[#A3722A]"><Receipt size={18} /></span>
            <div>
              <h2 className="text-[15px] font-semibold text-[#1a1c1c]">Solicitar voucher</h2>
              <p className="text-[11px] font-medium text-[#827568]">{data?.identity.fullName ?? "Cargando…"}{data?.identity.institutionalCode ? ` · ${data.identity.institutionalCode}` : ""}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X size={18} /></button>
        </header>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {loading && <div className="flex items-center justify-center gap-2 py-16 text-sm font-medium text-slate-500"><Loader2 size={16} className="animate-spin" /> Cargando estado del voucher…</div>}
          {error && <div className="mb-4 flex items-start gap-2 rounded-lg border border-rose-100 bg-rose-50 p-3 text-[12px] font-medium text-rose-700"><AlertTriangle size={15} className="mt-0.5 shrink-0" />{error}</div>}
          {result && <div className="mb-4 flex items-start gap-2 rounded-lg border border-emerald-100 bg-emerald-50 p-3 text-[12px] font-medium text-emerald-700"><CheckCircle2 size={15} className="mt-0.5 shrink-0" />{result}</div>}

          {data && !loading && (
            <div className="space-y-4">
              {data.blocked && <div className="rounded-lg border border-violet-100 bg-violet-50 p-3 text-[12px] font-medium text-violet-800"><Clock size={14} className="mr-1 inline" />Existe una solicitud en curso o un voucher pendiente de facturación. No se permite un nuevo cobro hasta reconciliarlo.</div>}

              <section>
                <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-[#827568]">Cuotas pendientes</h3>
                {data.pending.length === 0 ? <p className="rounded-lg border border-[#EDEAE4] bg-[#FFFEFC] p-4 text-[12px] font-medium text-[#5F5E5D]">Sin cuotas pendientes para voucher.</p> : (
                  <ul className="divide-y divide-[#F1F0EE] rounded-lg border border-[#EDEAE4]">
                    {data.pending.map((item) => {
                      const id = key(item);
                      return <li key={id} className="flex items-center gap-3 px-3 py-2.5">
                        <input type="checkbox" checked={selected.has(id)} disabled={data.blocked} onChange={(event) => setSelected((prev) => { const next = new Set(prev); if (event.target.checked) next.add(id); else next.delete(id); return next; })} className="h-4 w-4 rounded border-slate-300" />
                        <span className="flex-1 text-[13px] font-semibold text-[#1a1c1c]">{item.concepto === "CUOTA" ? `Cuota ${item.anno}` : `Inscripción ${item.anno}`}</span>
                        <span className="text-[13px] font-semibold tabular-nums text-[#1a1c1c]">{item.moneda} {item.monto.toFixed(2)}</span>
                      </li>;
                    })}
                  </ul>
                )}
              </section>

              <section className="grid gap-3 sm:grid-cols-2">
                <label className="block text-[12px] font-semibold text-[#504539]">Medio de pago
                  <select value={tipoPago} disabled={data.blocked} onChange={(event) => setTipoPago(Number(event.target.value))} className="mt-1 h-10 w-full rounded-lg border border-[#E4E2E0] bg-white px-3 text-[13px] font-medium text-[#1a1c1c]">
                    {PAYMENT_TYPES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                </label>
                <div className="rounded-lg border border-[#EDEAE4] bg-[#FDFBF8] p-3 text-right">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[#827568]">Total</p>
                  <p className="text-[18px] font-semibold tabular-nums text-[#1a1c1c]">S/ {total.toFixed(2)}</p>
                </div>
              </section>

              <BillingDataSection
                billingData={billingData}
                setBillingData={setBillingData}
                applicant={{ documentNumber: data.identity.documentNumber, fullName: data.identity.fullName, address: data.identity.address ?? "" }}
                showIntroModal={false}
                compact
              />
              {!boletaMatchesApplicant && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-[12px] font-medium text-amber-800">La boleta debe emitirse a nombre del asociado. Para facturar a un tercero/empresa, seleccione RUC.</p>
              )}

              <button type="button" disabled={submitting || data.blocked || selectedLines.length === 0 || !billingReady} onClick={() => void submit()} className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#7F561E] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#5F3E11] disabled:cursor-not-allowed disabled:opacity-50">
                {submitting ? <Loader2 size={15} className="animate-spin" /> : <Receipt size={15} />} Generar voucher
              </button>

              {data.requests.length > 0 && (
                <section>
                  <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-[#827568]">Solicitudes</h3>
                  <ul className="space-y-2">
                    {data.requests.map((request) => {
                      const meta = STATUS_LABEL[request.status] ?? { label: request.status, tone: "bg-slate-100 text-slate-600" };
                      return <li key={request.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-[#EDEAE4] p-3">
                        <span className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${meta.tone}`}>{meta.label}</span>
                        <span className="font-mono text-[11px] text-[#827568]">{request.operationNumber}</span>
                        {request.voucher != null && <span className="text-[11px] font-semibold text-violet-700">Voucher {request.voucher}</span>}
                        <span className="text-[11px] font-semibold tabular-nums text-[#1a1c1c]">{request.currency} {request.totalAmount}</span>
                        {(request.status === "RETRYABLE" || request.status === "UNCERTAIN") && <button type="button" onClick={() => void reconcile(request.id, "retry")} className="ml-auto inline-flex items-center gap-1 rounded-md border border-[#E4E2E0] px-2 py-1 text-[11px] font-semibold text-[#7F561E] hover:bg-[#FDFBF8]"><RefreshCcw size={12} /> Reintentar</button>}
                        {request.status !== "FAILED" && request.status !== "CANCELLED" && <button type="button" onClick={() => void reconcile(request.id, "reconcile")} className="inline-flex items-center gap-1 rounded-md border border-[#E4E2E0] px-2 py-1 text-[11px] font-semibold text-[#7F561E] hover:bg-[#FDFBF8]">Reconciliar</button>}
                        {request.lastErrorMessage && <p className="w-full text-[11px] font-medium text-rose-600">{request.lastErrorMessage}</p>}
                      </li>;
                    })}
                  </ul>
                </section>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
