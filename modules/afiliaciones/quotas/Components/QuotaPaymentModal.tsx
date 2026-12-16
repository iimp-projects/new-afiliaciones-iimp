"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, CreditCard, Landmark, Loader2, Receipt, X } from "lucide-react";
import BillingDataSection, { type BillingDataValue } from "@/modules/afiliaciones/payments/Components/BillingDataSection";
import { billingDataSchema } from "@/modules/afiliaciones/payments/DTOs/billing.schema";
import { NiubizCheckout } from "@/modules/afiliaciones/payments/Components/NiubizCheckout";
import type { NiubizCheckoutConfig } from "@/modules/afiliaciones/payments/DTOs/Niubiz/NiubizCheckout.dto";
import { toBillingDocumentType } from "../Utils/voucherBilling";

type QuotaLine = {
  quotaId: number;
  sourceKey: string;
  concept: "CUOTA" | "INSCRIPCION";
  exigible: boolean;
  year: number;
  quotaNumber: number | null;
  currency: string;
  amount: string;
  accountingStatus: string;
  reason: string;
  periodStart: string | null;
  periodEnd: string | null;
};

type PaymentPreview = {
  identity: {
    personId: number;
    fullName: string;
    documentType: string;
    documentNumber: string;
    institutionalCode: string | null;
    categoryCode: string | null;
    email: string | null;
    address: string | null;
  };
  currentYear: number;
  canPayAdvance: boolean;
  blockingDebts: QuotaLine[];
  payableQuotas: QuotaLine[];
  classifications: QuotaLine[];
  totalsByCurrency: Array<{ currency: string; amount: string }>;
  membershipEnd: string | null;
};

const EMPTY_BILLING: BillingDataValue = { tipoDocumento: "DNI", numeroDocumento: "", razonSocial: "", direccionFiscal: "", responsable: "", emailFacturacion: "" };
const METHODS = [
  { value: "BANK_TRANSFER", label: "Transferencia" },
  { value: "CASH", label: "Efectivo" },
  { value: "UNKNOWN", label: "Otro / POS" },
] as const;

function money(amount: string, currency: string) {
  const value = Number(amount);
  return `${currency === "US$" ? "US$" : "S/"} ${Number.isFinite(value) ? value.toFixed(2) : amount}`;
}

function period(line: QuotaLine) {
  return line.periodStart && line.periodEnd ? `${line.periodStart} — ${line.periodEnd}` : "Por definir";
}

function idKey() {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  return `quota-pay-${Date.now()}-${Math.random().toString(36).slice(2, 18)}`;
}

export function QuotaPaymentModal({ personId, onClose, onChanged, onCreateAnnualities, canManage = true }: { personId: number; onClose: () => void; onChanged?: () => void; onCreateAnnualities?: () => void; canManage?: boolean }) {
  const [preview, setPreview] = useState<PaymentPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [result, setResult] = useState<string>("");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [mode, setMode] = useState<"MANUAL" | "GATEWAY">("MANUAL");
  const [method, setMethod] = useState<string>("BANK_TRANSFER");
  const [reference, setReference] = useState("");
  const [paidAt, setPaidAt] = useState(() => new Date().toISOString().slice(0, 10));
  const [billing, setBilling] = useState<BillingDataValue>(EMPTY_BILLING);
  const [submitting, setSubmitting] = useState(false);
  const [checkout, setCheckout] = useState<NiubizCheckoutConfig | null>(null);
  const keyRef = useRef<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/afiliaciones/quotas/associates/${personId}/payment`, { signal, cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.message ?? "No se pudo cargar la vista previa de pago.");
      const data = body.data as PaymentPreview;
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
      if ((cause as Error)?.name !== "AbortError") setError(cause instanceof Error ? cause.message : "No se pudo cargar la vista previa.");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [personId]);

  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [load]);

  const selectedLines = useMemo(() => (preview?.payableQuotas ?? []).filter((item) => selected.has(item.quotaId)), [preview, selected]);
  const currencies = useMemo(() => [...new Set(selectedLines.map((item) => item.currency))], [selectedLines]);
  const total = useMemo(() => selectedLines.reduce((sum, item) => sum + Number(item.amount), 0).toFixed(2), [selectedLines]);
  const billingValid = billingDataSchema.safeParse(billing).success;
  const requiredQuotaIds = useMemo(
    () => (preview?.classifications ?? [])
      .filter((item) => item.concept === "CUOTA" && item.exigible && ["CURRENT_EXIGIBLE", "OVERDUE_FROM_2010"].includes(item.reason))
      .map((item) => item.quotaId),
    [preview],
  );
  const missingRequiredQuotaIds = useMemo(() => requiredQuotaIds.filter((id) => !selected.has(id)), [requiredQuotaIds, selected]);
  const canSubmit = Boolean(preview?.canPayAdvance) && missingRequiredQuotaIds.length === 0 && selectedLines.length > 0 && currencies.length === 1 && billingValid && !submitting;

  const toggle = (quotaId: number) => {
    keyRef.current = null;
    setCheckout(null);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(quotaId)) next.delete(quotaId);
      else next.add(quotaId);
      return next;
    });
  };

  const submit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setError("");
    setResult("");
    setCheckout(null);
    const idempotencyKey = keyRef.current ?? idKey();
    keyRef.current = idempotencyKey;
    try {
      if (mode === "MANUAL") {
        const response = await fetch(`/api/afiliaciones/quotas/associates/${personId}/payment`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "manual",
            idempotencyKey,
            quotaIds: selectedLines.map((item) => item.quotaId),
            method,
            paidAt: new Date(`${paidAt}T12:00:00.000Z`).toISOString(),
            reference: reference.trim() || null,
            billing,
          }),
        });
        const body = await response.json();
        if (!response.ok) throw new Error(body?.message ?? "No se pudo registrar el pago manual.");
        const data = body.data;
        setResult(data.outcome === "COMPLETED"
          ? `${data.message} Voucher ${data.voucher ?? "—"} (${data.voucherMode ?? "LOCAL"}). Vigencia hasta ${data.membershipEnd ?? "—"}.`
          : data.message);
        if (data.outcome === "COMPLETED") keyRef.current = null;
      } else {
        const response = await fetch(`/api/afiliaciones/quotas/associates/${personId}/gateway`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            idempotencyKey,
            quotaIds: selectedLines.map((item) => item.quotaId),
            billing,
          }),
        });
        const body = await response.json();
        if (!response.ok) throw new Error(body?.message ?? "No se pudo iniciar el pago por pasarela.");
        const data = body.data;
        setResult(`${data.message}${data.voucher != null ? ` Voucher ${data.voucher} (${data.voucherMode ?? "LOCAL"}).` : ""} Vigencia hasta ${data.membershipEnd ?? "—"}.`);
        if (data.outcome === "PAID") keyRef.current = null;
        if (data.checkout) setCheckout(data.checkout as NiubizCheckoutConfig);
      }
      await load();
      onChanged?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo procesar el pago.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[280] flex items-end justify-center bg-slate-950/55 p-0 backdrop-blur-[2px] sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label="Gestionar cuotas y pago anticipado">
      <section className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl">
        <header className="flex items-start justify-between gap-3 border-b border-[#E4E2E0] bg-[#172A45] px-5 py-4 text-white">
          <div>
            <h2 className="text-base font-semibold tracking-tight">Gestionar cuotas y pago anticipado</h2>
            <p className="mt-0.5 text-[11px] font-medium text-white/70">{preview?.identity.fullName ?? "Cargando asociado…"}{preview?.identity.institutionalCode ? ` · ${preview.identity.institutionalCode}` : ""}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="rounded-lg p-1.5 text-white/70 hover:bg-white/10 hover:text-white"><X size={18} /></button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {loading && <div className="flex items-center justify-center gap-2 py-14 text-sm font-medium text-slate-500"><Loader2 size={16} className="animate-spin" /> Cargando cuotas y elegibilidad…</div>}
          {error && <div role="alert" className="mb-4 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-800"><AlertTriangle size={15} className="mt-0.5 shrink-0" />{error}</div>}
          {result && <div className="mb-4 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-emerald-800"><CheckCircle2 size={15} className="mt-0.5 shrink-0" />{result}</div>}

          {preview && !loading && (
            <div className="space-y-4">
              <section className="grid gap-3 rounded-xl border border-[#E4E2E0] bg-[#FDFBF8] p-4 sm:grid-cols-3">
                <div><p className="text-[10px] font-bold uppercase tracking-wide text-[#827568]">Vigencia confirmada</p><p className="mt-1 text-sm font-semibold text-[#172A45]">{preview.membershipEnd ?? "Sin pagos confirmados"}</p></div>
                <div><p className="text-[10px] font-bold uppercase tracking-wide text-[#827568]">Cuotas pagables</p><p className="mt-1 text-sm font-semibold text-[#172A45]">{preview.payableQuotas.length}</p></div>
                <div><p className="text-[10px] font-bold uppercase tracking-wide text-[#827568]">Año de referencia</p><p className="mt-1 text-sm font-semibold text-[#172A45]">{preview.currentYear}</p></div>
              </section>

              {preview.blockingDebts.length > 0 && (
                <section className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900">
                  <p className="flex items-center gap-1.5 font-bold"><AlertTriangle size={15} /> Obligaciones vencidas desde 2010 pendientes de regularizar</p>
                  <p className="mt-1">Regularice primero: {preview.blockingDebts.map((item) => `${item.year} (${money(item.amount, item.currency)})`).join(", ")}. Las deudas anteriores a 2010 no bloquean.</p>
                </section>
              )}
              {missingRequiredQuotaIds.length > 0 && (
                <section className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-medium text-amber-900">
                  Para continuar, incluya en la misma selección las obligaciones exigibles pendientes de regularización.
                </section>
              )}

              <section>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-[#827568]">Cuotas pendientes / futuras</h3>
                  {onCreateAnnualities && canManage && <button type="button" onClick={onCreateAnnualities} className="rounded-lg border border-[#C5A059] px-3 py-1.5 text-[11px] font-semibold text-[#172A45] hover:bg-[#FDFBF8]">Crear anualidades</button>}
                </div>
                {preview.payableQuotas.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-[#E4E2E0] bg-slate-50 p-5 text-center text-xs font-medium text-slate-500">No hay cuotas pendientes generadas para pago. Cree primero las anualidades.</p>
                ) : (
                  <ul className="divide-y divide-[#F1F0EE] rounded-xl border border-[#E4E2E0]">
                    {preview.payableQuotas.map((line) => {
                      const future = line.year > preview.currentYear;
                      return (
                        <li key={line.quotaId} className="flex flex-wrap items-center gap-3 px-3 py-3">
                          <input type="checkbox" aria-label={`Seleccionar cuota ${line.year}`} checked={selected.has(line.quotaId)} onChange={() => toggle(line.quotaId)} className="h-4 w-4 rounded border-slate-300" />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold text-[#172A45]">Cuota {line.year} {line.quotaNumber != null ? `· N.º ${line.quotaNumber}` : ""}</p>
                            <p className="text-[11px] font-medium text-[#827568]">{period(line)} · {future ? "Futura no exigible" : "Exigible"}</p>
                          </div>
                          <span className="text-sm font-semibold tabular-nums text-[#172A45]">{money(line.amount, line.currency)}</span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              {preview.payableQuotas.length > 0 && (
                <>
                  <section className="grid gap-3 sm:grid-cols-2">
                    <div className="flex rounded-xl border border-[#E4E2E0] p-1">
                      <button type="button" onClick={() => { keyRef.current = null; setCheckout(null); setMode("MANUAL"); }} className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold ${mode === "MANUAL" ? "bg-[#172A45] text-white" : "text-[#5F5E5D] hover:bg-slate-50"}`}><Receipt size={14} /> Pago manual</button>
                      <button type="button" onClick={() => { keyRef.current = null; setCheckout(null); setMode("GATEWAY"); }} className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold ${mode === "GATEWAY" ? "bg-[#172A45] text-white" : "text-[#5F5E5D] hover:bg-slate-50"}`}><CreditCard size={14} /> Pasarela Niubiz</button>
                    </div>
                    {mode === "MANUAL" && (
                      <div className="grid grid-cols-2 gap-2">
                        <label className="text-[11px] font-semibold text-[#504539]">Medio
                          <select aria-label="Medio de pago manual" value={method} onChange={(event) => { keyRef.current = null; setMethod(event.target.value); }} className="mt-1 h-9 w-full rounded-lg border border-[#E4E2E0] bg-white px-2 text-xs">
                            {METHODS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                          </select>
                        </label>
                        <label className="text-[11px] font-semibold text-[#504539]">Fecha de pago
                          <input aria-label="Fecha de pago" type="date" value={paidAt} onChange={(event) => { keyRef.current = null; setPaidAt(event.target.value); }} className="mt-1 h-9 w-full rounded-lg border border-[#E4E2E0] px-2 text-xs" />
                        </label>
                        <label className="col-span-2 text-[11px] font-semibold text-[#504539]">Referencia bancaria (opcional)
                          <input aria-label="Referencia bancaria" value={reference} onChange={(event) => { keyRef.current = null; setReference(event.target.value); }} className="mt-1 h-9 w-full rounded-lg border border-[#E4E2E0] px-2 text-xs" />
                        </label>
                      </div>
                    )}
                  </section>

                  <BillingDataSection billingData={billing} setBillingData={(value) => { keyRef.current = null; setBilling(value); }} applicant={{ documentNumber: preview.identity.documentNumber, fullName: preview.identity.fullName, address: preview.identity.address ?? "" }} showIntroModal={false} compact />

                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#C5A059]/50 bg-[#FDFBF8] p-4">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wide text-[#827568]">Total seleccionado ({selectedLines.length} cuota(s))</p>
                      <p className="text-lg font-semibold tabular-nums text-[#172A45]">{currencies.length === 1 ? money(total, currencies[0]) : "Seleccione una sola moneda"}</p>
                      {mode === "GATEWAY" && currencies.some((currency) => currency !== "S/") && <p className="text-[11px] font-semibold text-amber-700">La pasarela local habilitada solo admite cuotas en soles.</p>}
                    </div>
                    <button type="button" disabled={!canSubmit || (mode === "GATEWAY" && currencies.some((currency) => currency !== "S/"))} onClick={() => void submit()} className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-[#172A45] px-5 text-sm font-semibold text-white hover:bg-[#22395b] disabled:cursor-not-allowed disabled:opacity-50">
                      {submitting ? <Loader2 size={15} className="animate-spin" /> : <Landmark size={15} />}
                      {mode === "MANUAL" ? "Registrar pago y voucher" : "Iniciar pago Niubiz"}
                    </button>
                  </div>
                  {checkout && (
                    <section className="rounded-xl border border-[#E8D09E] bg-[#FDFBF8] p-4">
                      <p className="mb-3 text-center text-xs font-semibold text-[#7F561E]">Complete el pago en el Checkout seguro de Niubiz</p>
                      <NiubizCheckout config={checkout} autoOpen />
                    </section>
                  )}
                  <p className="text-[11px] leading-5 text-[#827568]">El pago se calcula en el backend. No se crean cuotas implícitamente al confirmar el pago. En LOCAL la emisión SIE se muestra como simulación cuando el flag de simulación está habilitado.</p>
                </>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
