"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FileText, Info, Trash2, Upload, X } from "lucide-react";
import BillingDataSection, { type BillingDataValue } from "@/modules/afiliaciones/payments/Components/BillingDataSection";
import { billingDataSchema } from "@/modules/afiliaciones/payments/DTOs/billing.schema";
import { AppSelect, type AppSelectOption } from "@/modules/shared/Components/Form/AppSelect";

interface Amounts {
  registrationAmount: number;
  membershipFeeAmount: number;
  totalAmount: number;
  currency: "PEN";
}

interface Applicant {
  documentType: string;
  documentNumber: string;
  fullName: string;
  address: string;
  email: string;
}

const EMPTY_BILLING: BillingDataValue = { tipoDocumento: "DNI", numeroDocumento: "", razonSocial: "", direccionFiscal: "", responsable: "", emailFacturacion: "" };

const PAYMENT_METHOD_OPTIONS: AppSelectOption[] = [
  { value: "BANK_TRANSFER", label: "Transferencia / depósito bancario" },
  { value: "CASH", label: "Efectivo" },
  { value: "UNKNOWN", label: "Otro medio" },
];

function toBillingDocumentType(value: string): BillingDataValue["tipoDocumento"] {
  return value === "CE" || value === "PASSPORT" || value === "RUC" ? value : "DNI";
}

function buildInitialBilling(applicant: Applicant | undefined): BillingDataValue {
  if (!applicant) return EMPTY_BILLING;
  return {
    tipoDocumento: toBillingDocumentType(applicant.documentType),
    numeroDocumento: applicant.documentNumber ?? "",
    razonSocial: applicant.fullName ?? "",
    direccionFiscal: applicant.address ?? "",
    responsable: applicant.fullName ?? "",
    emailFacturacion: applicant.email ?? "",
  };
}

interface Props {
  open: boolean;
  applicationId: number | null;
  onClose: () => void;
  onRegistered: (warnings: string[]) => void;
}

const inputClass = "h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none transition-colors duration-150 focus:border-[#172a45] focus:ring-2 focus:ring-[#172a45]/15 disabled:bg-slate-50 disabled:text-slate-400";
const labelClass = "text-[13px] font-medium text-slate-700";
const money = (value: number) => new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN" }).format(value);
const today = () => new Date().toISOString().slice(0, 10);
const formatBytes = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const Divider = () => <hr className="h-px w-full border-0 bg-slate-200/70" />;

export function ManualPaymentModal({ open, applicationId, onClose, onRegistered }: Props) {
  const [loading, setLoading] = useState(false);
  const [eligibility, setEligibility] = useState<{ eligible: boolean; alreadyPaid: boolean; status: string; amounts: Amounts; applicant?: Applicant } | null>(null);
  const [billingData, setBillingData] = useState<BillingDataValue>(EMPTY_BILLING);
  const billingValid = billingDataSchema.safeParse(billingData).success;
  const [method, setMethod] = useState("BANK_TRANSFER");
  const [reference, setReference] = useState("");
  const [paidAt, setPaidAt] = useState(today());
  const [comment, setComment] = useState("");
  const [proof, setProof] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || !applicationId) return;
    setLoading(true);
    setError(null);
    setEligibility(null);
    setMethod("BANK_TRANSFER");
    setReference("");
    setPaidAt(today());
    setComment("");
    setProof(null);
    setBillingData(EMPTY_BILLING);
    void fetch(`/api/afiliaciones/expedientes/${applicationId}/manual-payment`, { cache: "no-store" })
      .then((response) => response.json())
      .then((body) => {
        if (!body.success) throw new Error(body.message);
        setEligibility(body.data);
        setBillingData(buildInitialBilling(body.data?.applicant));
      })
      .catch((loadError) => setError(loadError instanceof Error ? loadError.message : "No fue posible consultar el expediente."))
      .finally(() => setLoading(false));
  }, [open, applicationId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !saving) onClose(); };
    document.addEventListener("keydown", onKey);
    const focusTimer = window.setTimeout(() => dialogRef.current?.focus(), 0);
    return () => { document.removeEventListener("keydown", onKey); window.clearTimeout(focusTimer); };
  }, [open, saving, onClose]);

  const clearProof = () => {
    setProof(null);
    if (fileRef.current) fileRef.current.value = "";
  };

  const submit = async () => {
    if (!applicationId || !proof) return;
    setSaving(true);
    setError(null);
    try {
      const form = new FormData();
      form.set("method", method);
      form.set("reference", reference);
      form.set("paidAt", paidAt);
      form.set("comment", comment);
      form.set("proof", proof);
      form.set("billingTipoDocumento", billingData.tipoDocumento);
      form.set("billingNumeroDocumento", billingData.numeroDocumento);
      form.set("billingRazonSocial", billingData.razonSocial);
      form.set("billingDireccionFiscal", billingData.direccionFiscal);
      form.set("billingResponsable", billingData.responsable);
      form.set("billingEmailFacturacion", billingData.emailFacturacion);
      const response = await fetch(`/api/afiliaciones/expedientes/${applicationId}/manual-payment`, { method: "POST", body: form });
      const body = await response.json();
      if (!response.ok) throw new Error(body.message);
      onRegistered(body.data?.warnings ?? []);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "No fue posible registrar el pago manual.");
    } finally {
      setSaving(false);
    }
  };

  if (!open || typeof document === "undefined") return null;

  const isInvoice = billingData.tipoDocumento === "RUC";

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="manual-payment-title"
      aria-describedby="manual-payment-desc"
      className="fixed inset-0 z-[1000000] flex items-center justify-center bg-slate-900/55 p-4 sm:p-6"
      onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="flex max-h-[92vh] w-full max-w-[760px] flex-col overflow-hidden rounded-2xl bg-white shadow-xl outline-none"
      >
        {/* Cabecera fija */}
        <header className="flex shrink-0 items-start justify-between gap-4 border-b border-slate-200 px-6 py-5 sm:px-8">
          <div className="min-w-0">
            <h2 id="manual-payment-title" className="text-[21px] font-semibold leading-tight tracking-tight text-slate-900">Registrar pago manual</h2>
            <p id="manual-payment-desc" className="mt-1 text-[13px] leading-relaxed text-slate-500">Registra y valida un pago realizado fuera de la pasarela.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar" disabled={saving} className="shrink-0 rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 focus-visible:ring-2 focus-visible:ring-[#172a45]/30 disabled:opacity-50">
            <X size={18} />
          </button>
        </header>

        {/* Cuerpo con scroll interno */}
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6 sm:px-8">
          {loading && (
            <p className="flex items-center gap-2 text-[13px] font-medium text-slate-500">
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[#172a45] border-t-transparent" /> Consultando expediente…
            </p>
          )}

          {eligibility && (
            <div className="space-y-6">
              {!eligibility.eligible && (
                <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] font-medium text-amber-800">
                  {eligibility.alreadyPaid ? "Este expediente ya tiene un pago registrado." : `El expediente está en estado ${eligibility.status} y no está apto para pago.`}
                </p>
              )}

              {eligibility.eligible && (
                <>
                  {/* 1. Datos del pago */}
                  <section className="space-y-4">
                    <h3 className="text-[15px] font-semibold text-slate-900">Datos del pago</h3>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="grid gap-1.5">
                        <span className={labelClass}>Medio de pago <span className="text-red-500">*</span></span>
                        <AppSelect
                          value={method}
                          options={PAYMENT_METHOD_OPTIONS}
                          onChange={(value) => setMethod(value)}
                          placeholder="Seleccione medio de pago"
                          aria-label="Medio de pago"
                          portal
                          className="[&>button]:h-11 [&>button]:rounded-lg"
                        />
                      </div>
                      <label className="grid gap-1.5">
                        <span className={labelClass}>Fecha de pago <span className="text-red-500">*</span></span>
                        <input type="date" className={inputClass} value={paidAt} max={today()} onChange={(event) => setPaidAt(event.target.value)} />
                      </label>
                      <label className="grid gap-1.5 sm:col-span-2">
                        <span className={labelClass}>Número de operación / referencia <span className="text-slate-400">(opcional)</span></span>
                        <input className={inputClass} value={reference} onChange={(event) => setReference(event.target.value)} placeholder="Ej. 00123456" />
                      </label>
                    </div>
                  </section>

                  <Divider />

                  {/* 2. Datos de facturación */}
                  <section className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-[15px] font-semibold text-slate-900">Datos de facturación</h3>
                      <span className="inline-flex items-center gap-1.5 rounded-md border border-[#E6D3A8] bg-gradient-to-b from-[#FDF9F0] to-[#F6E9CC] px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-[#8C622C] shadow-[0_1px_4px_-1px_rgba(197,160,89,0.28)]">
                        <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[#C5A059]" />
                        {isInvoice ? "Factura" : "Boleta"}
                      </span>
                    </div>
                    <BillingDataSection
                      billingData={billingData}
                      setBillingData={setBillingData}
                      applicant={eligibility.applicant ? { documentNumber: eligibility.applicant.documentNumber, fullName: eligibility.applicant.fullName, address: eligibility.applicant.address } : undefined}
                      showIntroModal={false}
                      compact
                      flat
                      showHeader={false}
                    />
                  </section>

                  <Divider />

                  {/* 3. Comprobante de pago */}
                  <section className="space-y-3">
                    <h3 className="text-[15px] font-semibold text-slate-900">Comprobante de pago</h3>
                    <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/60 p-4 sm:p-5">
                      <div className="flex flex-col items-center gap-4 text-center sm:flex-row sm:items-center sm:justify-between sm:text-left">
                        <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-center">
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500">
                            <Upload size={18} />
                          </span>
                          <div>
                            <p className="text-sm font-semibold text-slate-800">Seleccionar comprobante <span className="text-red-500">*</span></p>
                            <p className="mt-0.5 text-[12px] text-slate-500">PDF, JPG, PNG o WEBP · Máximo 10 MB</p>
                          </div>
                        </div>
                        <button type="button" onClick={() => fileRef.current?.click()} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-[#172a45]/30">
                          <Upload size={14} /> {proof ? "Reemplazar archivo" : "Adjuntar archivo"}
                        </button>
                      </div>

                      {proof && (
                        <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                          <FileText size={16} className="shrink-0 text-slate-500" />
                          <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-slate-800">{proof.name}</span>
                          <span className="text-[12px] tabular-nums text-slate-500">{formatBytes(proof.size)}</span>
                          <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-700">Adjunto</span>
                          <button type="button" onClick={clearProof} className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[12px] font-medium text-rose-600 transition-colors hover:bg-rose-50">
                            <Trash2 size={13} /> Eliminar
                          </button>
                        </div>
                      )}
                      <input ref={fileRef} type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="hidden" onChange={(event) => setProof(event.target.files?.[0] ?? null)} />
                    </div>
                  </section>

                  <Divider />

                  {/* 4. Observaciones */}
                  <section className="space-y-2">
                    <label htmlFor="manual-payment-comment" className={labelClass}>Observaciones (opcional)</label>
                    <textarea
                      id="manual-payment-comment"
                      className="min-h-[80px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition-colors duration-150 focus:border-[#172a45] focus:ring-2 focus:ring-[#172a45]/15"
                      maxLength={1000}
                      value={comment}
                      onChange={(event) => setComment(event.target.value)}
                      placeholder="Escribe una observación sobre el pago…"
                    />
                  </section>

                  <Divider />

                  {/* 5. Resumen del pago */}
                  <section className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:p-5">
                    <h3 className="text-[15px] font-semibold text-slate-900">Resumen del pago</h3>
                    <dl className="mt-3 space-y-2 text-[13px]">
                      <div className="flex items-center justify-between gap-4">
                        <dt className="text-slate-600">Inscripción</dt>
                        <dd className="tabular-nums font-medium text-slate-800">{money(eligibility.amounts.registrationAmount)}</dd>
                      </div>
                      <div className="flex items-center justify-between gap-4">
                        <dt className="text-slate-600">Cuota de afiliación</dt>
                        <dd className="tabular-nums font-medium text-slate-800">{money(eligibility.amounts.membershipFeeAmount)}</dd>
                      </div>
                      <div className="mt-2 flex items-end justify-between gap-4 border-t border-slate-200 pt-3">
                        <dt className="text-[13px] font-semibold text-slate-700">Total a registrar</dt>
                        <dd className="text-[26px] font-semibold leading-none tabular-nums text-[#172a45]">{money(eligibility.amounts.totalAmount)}</dd>
                      </div>
                    </dl>
                  </section>

                  {/* 6. Confirmación */}
                  <div className="flex items-start gap-2 text-[12px] leading-relaxed text-slate-500">
                    <Info size={15} className="mt-0.5 shrink-0 text-slate-400" />
                    <p>Al confirmar, el expediente pasará a <strong className="font-semibold text-slate-600">COMPLETADO</strong>, se guardará el comprobante, se creará o activará la cuenta del asociado y se enviarán los correos de activación y confirmación de pago.</p>
                  </div>
                </>
              )}

              {error && (
                <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-medium text-rose-700">{error}</p>
              )}
            </div>
          )}

          {!eligibility && !loading && error && (
            <p role="alert" className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-medium text-rose-700">{error}</p>
          )}
        </div>

        {/* Footer fijo */}
        <footer className="flex shrink-0 items-center justify-end gap-3 border-t border-slate-200 px-6 py-4 sm:px-8">
          <button type="button" onClick={onClose} disabled={saving} className="h-10 rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-[#172a45]/30 disabled:opacity-50">
            Cancelar
          </button>
          <button
            type="button"
            disabled={saving || loading || !eligibility?.eligible || !proof || !billingValid}
            onClick={() => void submit()}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#172a45] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#0f1e33] focus-visible:ring-2 focus-visible:ring-[#172a45]/40 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />}
            {saving ? "Registrando…" : "Registrar pago y completar"}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
