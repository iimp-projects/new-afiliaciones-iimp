"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { LoaderCircle, Save, X } from "lucide-react";
import type { IntegrationCorrectionData } from "@/modules/afiliaciones/associates-integration/Services/AssociateIntegrationCorrectionService";

type FormState = {
  firstName: string;
  paternalLastName: string;
  maternalLastName: string;
  gender: string;
  email: string;
  phone: string;
  address: string;
  receiptType: string;
  documentType: string;
  taxId: string;
  businessName: string;
  billingAddress: string;
  billingContact: string;
  billingEmail: string;
  reason: string;
};

const EMPTY_FORM: FormState = {
  firstName: "",
  paternalLastName: "",
  maternalLastName: "",
  gender: "",
  email: "",
  phone: "",
  address: "",
  receiptType: "",
  documentType: "",
  taxId: "",
  businessName: "",
  billingAddress: "",
  billingContact: "",
  billingEmail: "",
  reason: "",
};

const INPUT_CLASS = "h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none transition focus:border-[#C5A059] focus:ring-2 focus:ring-[#C5A059]/20";

function InputField({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block min-w-0"><span className="mb-1.5 block text-[11px] font-medium text-slate-500">{label}</span>{children}</label>;
}

export function EventSieCorrectionModal({ integrationId, onClose, onSaved }: { integrationId: number; onClose: () => void; onSaved: () => void }) {
  const [mounted, setMounted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [data, setData] = useState<IntegrationCorrectionData | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  useEffect(() => { setMounted(true); }, []);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape" && !saving) onClose(); };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [saving, onClose]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    void (async () => {
      try {
        const response = await fetch(`/api/afiliaciones/eventos/inscripciones/sie/correction/${integrationId}`, { signal: controller.signal, cache: "no-store" });
        const body = (await response.json()) as { success: boolean; data?: IntegrationCorrectionData; message?: string };
        if (!response.ok || !body.success || !body.data) throw new Error(body.message ?? "No fue posible cargar los datos de la integración.");
        if (controller.signal.aborted) return;
        const correction = body.data;
        setData(correction);
        setForm({
          firstName: correction.personal.firstName ?? "",
          paternalLastName: correction.personal.paternalLastName ?? "",
          maternalLastName: correction.personal.maternalLastName ?? "",
          gender: correction.personal.gender ?? "",
          email: correction.personal.email ?? "",
          phone: correction.personal.phone ?? "",
          address: correction.personal.address ?? "",
          receiptType: correction.billing?.receiptType ?? "",
          documentType: correction.billing?.documentType ?? "",
          taxId: correction.billing?.taxId ?? "",
          businessName: correction.billing?.businessName ?? "",
          billingAddress: correction.billing?.billingAddress ?? "",
          billingContact: correction.billing?.billingContact ?? "",
          billingEmail: correction.billing?.billingEmail ?? "",
          reason: "",
        });
      } catch (cause) {
        if (!controller.signal.aborted) setLoadError(cause instanceof Error ? cause.message : "No fue posible cargar los datos.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [integrationId]);

  if (!mounted) return null;

  const set = (key: keyof FormState, value: string) => setForm((current) => ({ ...current, [key]: value }));
  const showBilling = data ? data.affiliateType !== "STUDENT" : false;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setSaveError("");
    try {
      const payload = {
        reason: form.reason,
        personal: {
          firstName: form.firstName,
          paternalLastName: form.paternalLastName,
          maternalLastName: form.maternalLastName,
          gender: form.gender ? form.gender : null,
          email: form.email,
          phone: form.phone,
          address: form.address,
        },
        billing: showBilling
          ? {
              receiptType: form.receiptType || null,
              documentType: form.documentType || null,
              taxId: form.taxId,
              businessName: form.businessName,
              billingAddress: form.billingAddress,
              billingContact: form.billingContact,
              billingEmail: form.billingEmail,
            }
          : null,
      };
      const response = await fetch(`/api/afiliaciones/eventos/inscripciones/sie/correction/${integrationId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await response.json()) as { success: boolean; message?: string };
      if (!response.ok || !body.success) throw new Error(body.message ?? "No fue posible guardar la corrección.");
      onSaved();
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : "No fue posible guardar la corrección.");
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[300] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}>
      <form onSubmit={(event) => void submit(event)} role="dialog" aria-modal="true" aria-labelledby="sie-correction-title" className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <header className="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-5">
          <div>
            <h2 id="sie-correction-title" className="text-xl font-semibold tracking-tight text-slate-800">Corregir datos antes de reenviar a SIE</h2>
            <p className="mt-1 text-xs text-slate-500">Los cambios actualizan las tablas locales y reconstruyen el payload SIE de la integración.</p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Cerrar corrección" className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"><X size={20} /></button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto bg-slate-50/50 px-6 py-5">
          {loading ? (
            <div className="grid min-h-64 place-items-center"><LoaderCircle className="animate-spin text-[#C5A059]" /></div>
          ) : loadError ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{loadError}</div>
          ) : data && !data.canEdit ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Esta integración no se encuentra en estado corregible (debe estar en Requiere revisión / FAILED).</div>
          ) : (
            <div className="space-y-4">
              {data?.error.code || data?.error.message ? (
                <div className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800">
                  <p className="text-[11px] font-semibold uppercase tracking-widest text-rose-500">Error actual</p>
                  {data.error.code ? <p className="mt-1 font-medium">{data.error.code}</p> : null}
                  {data.error.message ? <p className="mt-0.5">{data.error.message}</p> : null}
                </div>
              ) : null}
              <section className="rounded-xl bg-white p-5">
                <h3 className="text-[11px] font-semibold uppercase tracking-widest text-slate-400">Datos personales y contacto</h3>
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <InputField label="Nombres"><input required value={form.firstName} onChange={(event) => set("firstName", event.target.value)} className={INPUT_CLASS} /></InputField>
                  <InputField label="Apellido paterno"><input required value={form.paternalLastName} onChange={(event) => set("paternalLastName", event.target.value)} className={INPUT_CLASS} /></InputField>
                  <InputField label="Apellido materno"><input required value={form.maternalLastName} onChange={(event) => set("maternalLastName", event.target.value)} className={INPUT_CLASS} /></InputField>
                  <InputField label="Género">
                    <select value={form.gender} onChange={(event) => set("gender", event.target.value)} className={INPUT_CLASS}>
                      <option value="">Sin dato</option>
                      <option value="MALE">Masculino</option>
                      <option value="FEMALE">Femenino</option>
                      <option value="OTHER">Otro</option>
                      <option value="PREFER_NOT_TO_SAY">Prefiere no decirlo</option>
                    </select>
                  </InputField>
                  <InputField label="Correo"><input required type="email" value={form.email} onChange={(event) => set("email", event.target.value)} className={INPUT_CLASS} /></InputField>
                  <InputField label="Teléfono"><input required value={form.phone} onChange={(event) => set("phone", event.target.value)} className={INPUT_CLASS} /></InputField>
                  <div className="sm:col-span-2"><InputField label="Dirección"><input required value={form.address} onChange={(event) => set("address", event.target.value)} className={INPUT_CLASS} /></InputField></div>
                </div>
              </section>
              {showBilling ? (
                <section className="rounded-xl bg-white p-5">
                  <h3 className="text-[11px] font-semibold uppercase tracking-widest text-slate-400">Facturación</h3>
                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <InputField label="Tipo de comprobante">
                      <select required value={form.receiptType} onChange={(event) => set("receiptType", event.target.value)} className={INPUT_CLASS}>
                        <option value="">Seleccionar</option>
                        <option value="BOLETA">Boleta de venta</option>
                        <option value="FACTURA">Factura comercial</option>
                      </select>
                    </InputField>
                    <InputField label="Tipo de documento">
                      <select required value={form.documentType} onChange={(event) => set("documentType", event.target.value)} className={INPUT_CLASS}>
                        <option value="">Seleccionar</option>
                        <option value="DNI">DNI</option>
                        <option value="CE">Carné de extranjería</option>
                        <option value="PASSPORT">Pasaporte</option>
                        <option value="RUC">RUC</option>
                      </select>
                    </InputField>
                    <InputField label="Número de documento / RUC"><input required value={form.taxId} onChange={(event) => set("taxId", event.target.value)} className={INPUT_CLASS} /></InputField>
                    <InputField label="Razón social / empresa"><input required value={form.businessName} onChange={(event) => set("businessName", event.target.value)} className={INPUT_CLASS} /></InputField>
                    <InputField label="Dirección fiscal"><input value={form.billingAddress} onChange={(event) => set("billingAddress", event.target.value)} className={INPUT_CLASS} /></InputField>
                    <InputField label="Contacto de facturación"><input value={form.billingContact} onChange={(event) => set("billingContact", event.target.value)} className={INPUT_CLASS} /></InputField>
                    <div className="sm:col-span-2"><InputField label="Correo de facturación"><input type="email" value={form.billingEmail} onChange={(event) => set("billingEmail", event.target.value)} className={INPUT_CLASS} /></InputField></div>
                  </div>
                </section>
              ) : null}
              <section className="rounded-xl bg-white p-5">
                <InputField label="Motivo de la corrección">
                  <textarea required minLength={3} maxLength={500} rows={3} value={form.reason} onChange={(event) => set("reason", event.target.value)} placeholder="Indica qué dato se corrigió y por qué." className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-[#C5A059] focus:ring-2 focus:ring-[#C5A059]/20" />
                </InputField>
                {saveError ? <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{saveError}</p> : null}
              </section>
            </div>
          )}
        </div>

        <footer className="flex justify-end gap-2 border-t border-slate-100 bg-white px-6 py-3.5">
          <button type="button" disabled={saving} onClick={onClose} className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40">Cancelar</button>
          <button type="submit" disabled={loading || saving || !data?.canEdit} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#C5A059] px-4 text-xs font-semibold text-white hover:bg-[#a67c00] disabled:opacity-50">{saving ? <LoaderCircle size={14} className="animate-spin" /> : <Save size={14} />}{saving ? "Guardando..." : "Guardar y reconstruir payload"}</button>
        </footer>
      </form>
    </div>,
    document.body,
  );
}
