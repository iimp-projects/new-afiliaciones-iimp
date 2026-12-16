"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, CreditCard, Loader2, RefreshCcw } from "lucide-react";
import BillingDataSection, { type BillingDataValue } from "@/modules/afiliaciones/payments/Components/BillingDataSection";
import { billingDataSchema } from "@/modules/afiliaciones/payments/DTOs/billing.schema";
import { NiubizCheckout } from "@/modules/afiliaciones/payments/Components/NiubizCheckout";
import type { NiubizCheckoutConfig } from "@/modules/afiliaciones/payments/DTOs/Niubiz/NiubizCheckout.dto";
import { toBillingDocumentType } from "@/modules/afiliaciones/quotas/Utils/voucherBilling";

type QuotaLine = { quotaId: number; concept: "CUOTA" | "INSCRIPCION"; exigible: boolean; year: number; quotaNumber: number | null; currency: string; amount: string; periodStart: string | null; periodEnd: string | null; reason: string };
type Preview = {
  identity: { fullName: string; documentType: string; documentNumber: string; email: string | null; address: string | null };
  currentYear: number;
  canPayAdvance: boolean;
  blockingDebts: QuotaLine[];
  payableQuotas: QuotaLine[];
  classifications: Array<QuotaLine & { accountingStatus: string; financialStatus: string | null; status?: string }>;
  totalsByCurrency: Array<{ currency: string; amount: string }>;
  membershipEnd: string | null;
};

const EMPTY_BILLING: BillingDataValue = { tipoDocumento: "DNI", numeroDocumento: "", razonSocial: "", direccionFiscal: "", responsable: "", emailFacturacion: "" };

function money(amount: string, currency: string) {
  const value = Number(amount);
  return `${currency === "US$" ? "US$" : "S/"} ${Number.isFinite(value) ? value.toFixed(2) : amount}`;
}

function quotaStatusLabel(item: { reason: string; accountingStatus?: string; financialStatus?: string | null }) {
  if (item.reason === "COVERED" || item.reason === "PAID") {
    return item.accountingStatus === "FACTURADO" ? "Pagada · comprobante emitido" : "Pagada · pendiente de facturación";
  }
  if (item.reason === "FUTURE_NON_EXIGIBLE") return "Cuota futura (no exigible)";
  if (item.reason === "CURRENT_EXIGIBLE") return "Pendiente de pago";
  if (item.reason === "OVERDUE_FROM_2010") return "Vencida · pendiente de regularizar";
  if (item.reason === "PARTIALLY_PAID") return "Pago parcial";
  if (item.reason === "HISTORICAL_BEFORE_2010") return "Histórica anterior a 2010";
  if (item.reason === "ANULLED_OR_NON_EXIGIBLE") return "Anulada / no exigible";
  if (item.reason === "UNKNOWN_NON_EXIGIBLE") return "Sin información financiera";
  return "Pendiente";
}

function newKey() {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  return `portal-quota-${Date.now()}-${Math.random().toString(36).slice(2, 18)}`;
}

export function AssociatePaymentsPanel({ initialRestoreReference }: { initialRestoreReference?: string }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [billing, setBilling] = useState<BillingDataValue>(EMPTY_BILLING);
  const [submitting, setSubmitting] = useState(false);
  const [checkout, setCheckout] = useState<NiubizCheckoutConfig | null>(null);
  const keyRef = useRef<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/mi-cuenta/cuotas", { signal, cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.message ?? "No fue posible cargar tus cuotas.");
      const data = body.data as Preview;
      setPreview(data);
      setSelected(new Set(data.payableQuotas.map((item) => item.quotaId)));
      setBilling({
        tipoDocumento: toBillingDocumentType(data.identity.documentType),
        numeroDocumento: data.identity.documentNumber,
        razonSocial: data.identity.fullName,
        direccionFiscal: data.identity.address ?? "",
        responsable: data.identity.fullName,
        emailFacturacion: data.identity.email ?? "",
      });
    } catch (cause) {
      if ((cause as Error)?.name !== "AbortError") setError(cause instanceof Error ? cause.message : "No fue posible cargar tus cuotas.");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [load]);

  useEffect(() => {
    if (!initialRestoreReference) return;
    let active = true;
    void fetch(`/api/payments/restore?payment_restore=${encodeURIComponent(initialRestoreReference)}`, { credentials: "include", cache: "no-store" })
      .then(async (response) => ({ ok: response.ok, body: await response.json().catch(() => null) }))
      .then(({ ok, body }) => {
        if (!active) return;
        const quotaPayment = body?.quotaPayment as { status?: string; recoveryPending?: boolean; message?: string } | undefined;
        if (!ok || !quotaPayment) {
          setError(body?.message ?? "No se pudo restaurar el resultado del pago.");
          return;
        }
        const text = quotaPayment.message ?? "Estado del pago recuperado.";
        if (quotaPayment.status === "PAID" && !quotaPayment.recoveryPending) setMessage(text);
        else if (quotaPayment.status === "FAILED") setError(text);
        else setMessage(text);
        void load();
      })
      .catch(() => { if (active) setError("No se pudo restaurar el resultado del pago."); });
    return () => { active = false; };
  }, [initialRestoreReference, load]);

  const selectedLines = useMemo(() => (preview?.payableQuotas ?? []).filter((item) => selected.has(item.quotaId)), [preview, selected]);
  const currency = selectedLines[0]?.currency ?? null;
  const sameCurrency = selectedLines.every((item) => item.currency === currency);
  const total = selectedLines.reduce((sum, item) => sum + Number(item.amount), 0).toFixed(2);
  const billingValid = billingDataSchema.safeParse(billing).success;
  const requiredQuotaIds = useMemo(
    () => (preview?.classifications ?? [])
      .filter((item) => item.concept === "CUOTA" && item.exigible && ["CURRENT_EXIGIBLE", "OVERDUE_FROM_2010"].includes(item.reason))
      .map((item) => item.quotaId),
    [preview],
  );
  const missingRequiredQuotaIds = useMemo(() => requiredQuotaIds.filter((id) => !selected.has(id)), [requiredQuotaIds, selected]);
  const canPay = Boolean(preview?.canPayAdvance) && missingRequiredQuotaIds.length === 0 && selectedLines.length > 0 && sameCurrency && currency === "S/" && billingValid && !submitting;

  const toggle = (id: number) => {
    keyRef.current = null;
    setCheckout(null);
    setSelected((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  };

  const pay = async () => {
    if (!canPay) return;
    setSubmitting(true);
    setError("");
    setMessage("");
    setCheckout(null);
    const idempotencyKey = keyRef.current ?? newKey();
    keyRef.current = idempotencyKey;
    try {
      const response = await fetch("/api/mi-cuenta/cuotas", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ idempotencyKey, quotaIds: selectedLines.map((item) => item.quotaId), billing }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.message ?? "No fue posible iniciar el pago.");
      const data = body.data;
      setMessage(`${data.message}${data.voucher != null ? ` Voucher ${data.voucher} (${data.voucherMode ?? "LOCAL"}).` : ""} Vigencia hasta ${data.membershipEnd ?? "—"}.`);
      if (data.outcome === "PAID") keyRef.current = null;
      if (data.checkout) setCheckout(data.checkout as NiubizCheckoutConfig);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No fue posible iniciar el pago.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <div className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white p-8 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" /> Cargando cuotas y pagos…</div>;

  return (
    <div className="space-y-5">
      {error && <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"><AlertTriangle size={17} className="mt-0.5 shrink-0" />{error}<button type="button" onClick={() => void load()} className="ml-auto inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2 py-1 text-xs font-bold"><RefreshCcw size={13} /> Reintentar</button></div>}
      {message && <div className="flex items-start gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800"><CheckCircle2 size={17} className="mt-0.5 shrink-0" />{message}</div>}
      {preview && (
        <>
          <section className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-3">
            <div><p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Vigencia confirmada</p><p className="mt-1 text-lg font-black text-[#172A45]">{preview.membershipEnd ?? "Sin pagos confirmados"}</p></div>
            <div><p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Cuotas por pagar</p><p className="mt-1 text-lg font-black text-[#172A45]">{preview.payableQuotas.length}</p></div>
            <div><p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Año de referencia</p><p className="mt-1 text-lg font-black text-[#172A45]">{preview.currentYear}</p></div>
          </section>
          {preview.blockingDebts.length > 0 && <section className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"><p className="font-bold">Regulariza tus cuotas vencidas desde 2010 antes de pagar ejercicios futuros.</p><p className="mt-1 text-xs">{preview.blockingDebts.map((item) => `${item.year}: ${money(item.amount, item.currency)}`).join(" · ")}</p></section>}
          {missingRequiredQuotaIds.length > 0 && <section className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">Incluye en la misma selección las obligaciones exigibles pendientes para poder continuar.</section>}
          {checkout && <section className="rounded-2xl border border-[#E8D09E] bg-[#FDFBF8] p-4"><p className="mb-3 text-center text-sm font-bold text-[#7F561E]">Complete el pago en el Checkout seguro de Niubiz</p><NiubizCheckout config={checkout} autoOpen /></section>}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-black text-slate-900">Cuotas actuales y futuras</h2>
            <p className="mt-1 text-sm text-slate-500">Las cuotas futuras no exigibles se muestran como próximas anualidades y no se consideran deuda vencida.</p>
            {preview.payableQuotas.length === 0 ? <p className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-500">No tienes cuotas pendientes generadas. El área administrativa debe crearlas antes del pago.</p> : (
              <ul className="mt-4 divide-y divide-slate-100 rounded-xl border border-slate-200">
                {preview.payableQuotas.map((line) => (
                  <li key={line.quotaId} className="flex flex-wrap items-center gap-3 px-4 py-3">
                    <input type="checkbox" aria-label={`Seleccionar cuota ${line.year}`} checked={selected.has(line.quotaId)} onChange={() => toggle(line.quotaId)} className="h-4 w-4 rounded border-slate-300" />
                    <div className="min-w-0 flex-1"><p className="text-sm font-bold text-[#172A45]">Cuota {line.year}{line.quotaNumber != null ? ` · N.º ${line.quotaNumber}` : ""}</p><p className="text-xs text-slate-500">{line.periodStart ?? "—"} — {line.periodEnd ?? "—"} · {line.year > preview.currentYear ? "Futura no exigible" : "Exigible"}</p></div>
                    <span className="text-sm font-bold tabular-nums text-[#172A45]">{money(line.amount, line.currency)}</span>
                  </li>
                ))}
              </ul>
            )}
            {preview.payableQuotas.length > 0 && (
              <div className="mt-4 space-y-4">
                <BillingDataSection billingData={billing} setBillingData={(value) => { keyRef.current = null; setBilling(value); }} applicant={{ documentNumber: preview.identity.documentNumber, fullName: preview.identity.fullName, address: preview.identity.address ?? "" }} showIntroModal={false} compact />
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#C5A059]/50 bg-[#FDFBF8] p-4">
                  <div><p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Total seleccionado</p><p className="text-lg font-black tabular-nums text-[#172A45]">{currency && sameCurrency ? money(total, currency) : "Seleccione una sola moneda"}</p>{currency && currency !== "S/" && <p className="text-xs font-semibold text-amber-700">Niubiz local solo admite cuotas en soles.</p>}</div>
                  <button type="button" disabled={!canPay} onClick={() => void pay()} className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#172A45] px-5 text-sm font-bold text-white hover:bg-[#22395b] disabled:cursor-not-allowed disabled:opacity-50">{submitting ? <Loader2 size={15} className="animate-spin" /> : <CreditCard size={15} />} Pagar con Niubiz</button>
                </div>
              </div>
            )}
          </section>
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-black text-slate-900">Historial y estado de cuotas</h2>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="border-b border-slate-100 text-[10px] uppercase tracking-wider text-slate-400"><tr><th className="px-2 py-2">Año</th><th className="px-2 py-2">Periodo</th><th className="px-2 py-2">Estado</th><th className="px-2 py-2 text-right">Importe</th></tr></thead>
                <tbody className="divide-y divide-slate-100">{preview.classifications.filter((item) => item.reason !== "PAID" && item.reason !== "COVERED" || true).map((item) => {
                  const statusLabel = quotaStatusLabel(item);
                  const paid = statusLabel.startsWith("Pagada");
                  return (
                    <tr key={item.quotaId}><td className="px-2 py-2 font-bold text-[#172A45]">{item.year}</td><td className="px-2 py-2 text-xs text-slate-500">{item.periodStart ?? "—"} — {item.periodEnd ?? "—"}</td><td className="px-2 py-2"><span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold ${paid ? "bg-emerald-50 text-emerald-700" : item.reason === "FUTURE_NON_EXIGIBLE" ? "bg-slate-100 text-slate-600" : "bg-amber-50 text-amber-700"}`}>{statusLabel}</span></td><td className="px-2 py-2 text-right font-semibold tabular-nums">{money(item.amount, item.currency)}</td></tr>
                  );
                })}</tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
