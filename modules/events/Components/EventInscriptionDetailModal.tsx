"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ClipboardList, X } from "lucide-react";
import type { QuotaAssociateDetail, QuotaHistoryRow } from "@/modules/afiliaciones/quotas/Models/QuotaAdmin";
import { accountingStatusLabel, accountingStatusTone, formatDate, formatDateTime, formatMoney } from "@/modules/afiliaciones/quotas/Components/quotaUi";
import { displayHistoryAmount, displayHistoryCurrency, historyPeriodLabel, inscriptionSyncLabel, inscriptionSyncTone } from "../Utils/eventQueries";

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  CARD: "Tarjeta",
  WALLET: "Billetera / Yape",
  BANK_TRANSFER: "Transferencia bancaria",
  CASH: "Efectivo",
  POINTS: "Puntos",
  UNKNOWN: "No registrado",
};

const RECEIPT_TYPE_LABELS: Record<string, string> = {
  BOLETA: "Boleta de venta",
  FACTURA: "Factura comercial",
};

const DOCUMENT_TYPE_LABELS: Record<string, string> = {
  DNI: "DNI",
  CE: "Carné de extranjería",
  PASSPORT: "Pasaporte",
  RUC: "RUC",
};

function paymentMethodLabel(value: string | null | undefined): string | null {
  if (!value) return null;
  return PAYMENT_METHOD_LABELS[value] ?? value;
}

function receiptTypeLabel(value: string | null | undefined): string | null {
  if (!value) return null;
  return RECEIPT_TYPE_LABELS[value] ?? value;
}

function documentTypeLabel(value: string | null | undefined): string | null {
  if (!value) return null;
  return DOCUMENT_TYPE_LABELS[value] ?? value;
}

function paymentOrderMethodLabel(payment: NonNullable<QuotaAssociateDetail["registration"]>["payment"]): string | null {
  if (!payment) return null;
  const brand = payment.brand?.toUpperCase() ?? null;
  if (payment.method === "WALLET" || brand === "YAPE") return "Yape / billetera";
  if (payment.method === "CARD" || payment.maskedCard || payment.brand) return "Tarjeta";
  if (payment.method === "BANK_TRANSFER") return "Transferencia bancaria";
  if (payment.method === "CASH") return "Efectivo";
  if (payment.gateway === "MOCK") return "Simulado";
  return null;
}

function genderLabel(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value === "MALE") return "Masculino";
  if (value === "FEMALE") return "Femenino";
  return value;
}

type TabKey = "resumen" | "participante" | "facturacion" | "orden" | "sincronizacion";

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: "resumen", label: "Resumen" },
  { key: "participante", label: "Participante" },
  { key: "facturacion", label: "Facturación" },
  { key: "orden", label: "Orden y pagos" },
  { key: "sincronizacion", label: "Sincronización" },
];

function Field({ label, value }: { label: string; value: ReactNode }) {
  const empty = value === null || value === undefined || value === "";
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-medium text-slate-400">{label}</dt>
      <dd className={`mt-1 text-sm ${empty ? "italic text-slate-400" : "text-slate-800"}`}>{empty ? "No registrado" : value}</dd>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h3 className="text-[11px] font-semibold uppercase tracking-widest text-slate-400">{title}</h3>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Badge({ className, children }: { className: string; children: ReactNode }) {
  return <span className={`inline-flex whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-normal ${className}`}>{children}</span>;
}

export function EventInscriptionDetailModal({ row, initialTab = "resumen", onClose }: { row: QuotaHistoryRow | null; initialTab?: TabKey; onClose: () => void }) {
  const [mounted, setMounted] = useState(false);
  const [activeTab, setActiveTab] = useState<TabKey>(initialTab);
  const [associateDetail, setAssociateDetail] = useState<QuotaAssociateDetail | null>(null);
  const [loadingRegistration, setLoadingRegistration] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => { setMounted(true); }, []);

  useEffect(() => {
    if (!row) return;
    setActiveTab(initialTab);
  }, [row, initialTab]);

  useEffect(() => {
    const personId = row?.personId;
    if (!personId) {
      setAssociateDetail(null);
      setLoadingRegistration(false);
      return;
    }
    const controller = new AbortController();
    setAssociateDetail(null);
    setLoadingRegistration(true);
    void (async () => {
      try {
        const query = row?.year != null ? `?year=${row.year}` : "";
        const response = await fetch(`/api/afiliaciones/quotas/associates/${personId}${query}`, { signal: controller.signal, cache: "no-store" });
        const body = (await response.json()) as { data?: QuotaAssociateDetail };
        if (response.ok && body?.data && !controller.signal.aborted) setAssociateDetail(body.data);
      } catch {
        if (!controller.signal.aborted) setAssociateDetail(null);
      } finally {
        if (!controller.signal.aborted) setLoadingRegistration(false);
      }
    })();
    return () => controller.abort();
  }, [row?.personId, row?.year]);

  useEffect(() => {
    if (!row) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const timer = window.setTimeout(() => closeRef.current?.focus(), 50);
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.clearTimeout(timer);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [row, onClose]);

  if (!mounted || !row) return null;

  const currency = displayHistoryCurrency(row);
  const fullName = row.personName ?? "Sin nombre";
  const documentValue = [row.documentType, row.documentNumber].filter(Boolean).join(" ") || "—";
  const receipt = row.receiptSerie || row.receiptNumber ? `${row.receiptSerie ?? ""} ${row.receiptNumber ?? ""}`.trim() : "—";
  const sieReference = row.socCod ? `${row.socCod}${row.socPagIte != null ? ` · ${row.socPagIte}` : ""}` : row.quotaNumber != null ? String(row.quotaNumber) : "—";
  const period = row.periodStart || row.periodEnd ? historyPeriodLabel(row) : "—";
  const v2 = row.contractVersion === "v2";
  const registration = associateDetail?.registration;
  const payment = registration?.payment ?? null;
  const billing = payment?.billing ?? null;
  const billingDocument = billing ? [documentTypeLabel(billing.documentType), billing.documentNumber].filter(Boolean).join(" ") : null;
  const paymentSourceLabel = payment ? (payment.source === "MANUAL" ? "Pago manual" : "Pasarela de pago") : null;
  const paymentCurrency = payment?.currency === "USD" ? "US$" : payment?.currency === "PEN" ? "S/" : currency;
  const proofUrl = payment?.proof ? `/api/afiliaciones/postulacion/file?url=${encodeURIComponent(payment.proof.fileUrl)}&redirect=1` : null;
  const proofIsImage = Boolean(payment?.proof?.mimeType?.startsWith("image/"));
  const participantDocumentType = associateDetail?.identity.documentType ?? row.documentType;
  const participantDocumentNumber = associateDetail?.identity.documentNumber ?? row.documentNumber;
  const participantDocument = [participantDocumentType, participantDocumentNumber].filter(Boolean).join(" ") || "—";
  const participantNames = registration?.names ?? fullName;
  const participantFatherLastName = registration?.fatherLastName;
  const participantMotherLastName = registration?.motherLastName;
  const participantBirthDate = registration?.birthDate ? formatDate(registration.birthDate) : null;
  const participantGender = genderLabel(registration?.gender);

  return createPortal(
    <div className="fixed inset-0 z-[270] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="event-inscription-title" className="flex h-[85vh] max-h-[840px] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <header className="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-5">
          <div className="flex min-w-0 items-start gap-3">
            <span className="mt-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#fdfaf5] text-[#a67c00]"><ClipboardList size={20} strokeWidth={2.25} /></span>
            <div className="min-w-0">
              <h2 id="event-inscription-title" className="truncate text-xl font-semibold tracking-tight text-slate-800">{fullName}</h2>
              <p className="mt-1 text-xs font-medium text-slate-500">Inscripción #{row.id} · {row.year}</p>
            </div>
          </div>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Cerrar detalle de inscripción" className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><X size={20} /></button>
        </header>

        <div role="tablist" aria-label="Secciones del detalle de inscripción" className="flex gap-2 overflow-x-auto border-b border-slate-200 bg-slate-50/70 px-5">
          {TABS.map((tab) => <button key={tab.key} type="button" role="tab" id={`event-inscription-tab-${tab.key}`} aria-controls={`event-inscription-panel-${tab.key}`} aria-selected={activeTab === tab.key} onClick={() => setActiveTab(tab.key)} className={`whitespace-nowrap border-b-2 px-4 py-4 text-sm font-medium transition-colors ${activeTab === tab.key ? "border-[#C5A059] text-[#a67c00]" : "border-transparent text-slate-500 hover:text-slate-700"}`}>{tab.label}</button>)}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto bg-slate-50/50 px-6 py-5">
          <div role="tabpanel" id="event-inscription-panel-resumen" aria-labelledby="event-inscription-tab-resumen" hidden={activeTab !== "resumen"} className="space-y-4">
            <Section title="Resumen de inscripción">
              <dl className="grid gap-4 sm:grid-cols-2">
                <Field label="Participante" value={fullName} />
                <Field label="Documento" value={documentValue} />
                <Field label="Código institucional" value={row.institutionalCode} />
                <Field label="Categoría" value={row.categoryName ?? row.categoryCode} />
                <Field label="Año" value={String(row.year)} />
                <Field label="Período" value={period} />
                <Field label="Estado contable" value={<Badge className={accountingStatusTone(row.accountingStatus)}>{accountingStatusLabel(row.accountingStatus)}</Badge>} />
                <Field label="Sincronización" value={<Badge className={inscriptionSyncTone(row)}>{inscriptionSyncLabel(row)}</Badge>} />
                <Field label="Pago reportado" value={formatDate(row.paidAt)} />
                <Field label="Comprobante" value={receipt} />
                <Field label="Última sincronización" value={formatDateTime(row.lastSeenAt)} />
              </dl>
              <div className="mt-5 rounded-xl bg-[#fdfaf5] px-4 py-4">
                {payment?.registrationAmount || payment?.membershipFeeAmount ? (
                  <div className="space-y-2">
                    {payment.registrationAmount ? <div className="flex items-center justify-between gap-4 text-sm"><span className="text-slate-500">Inscripción</span><span className="tabular-nums text-slate-800">{formatMoney(payment.registrationAmount, paymentCurrency)}</span></div> : null}
                    {payment.membershipFeeAmount ? <div className="flex items-center justify-between gap-4 text-sm"><span className="text-slate-500">Cuota de afiliación</span><span className="tabular-nums text-slate-800">{formatMoney(payment.membershipFeeAmount, paymentCurrency)}</span></div> : null}
                  </div>
                ) : null}
                <div className={`flex items-center justify-between gap-4 ${payment?.registrationAmount || payment?.membershipFeeAmount ? "mt-3" : ""}`}>
                  <div>
                    <span className="block text-[11px] font-semibold uppercase tracking-widest text-[#a67c00]">Total</span>
                    <span className="mt-0.5 block text-[11px] text-slate-400">{payment ? `${paymentSourceLabel ?? "Pago"} registrado` : "Importe de la inscripción"}</span>
                  </div>
                  <span className="whitespace-nowrap text-2xl font-semibold leading-none text-[#a67c00] tabular-nums">{payment?.totalAmount ? formatMoney(payment.totalAmount, paymentCurrency) : displayHistoryAmount(row)}</span>
                </div>
              </div>
            </Section>
          </div>

          <div role="tabpanel" id="event-inscription-panel-participante" aria-labelledby="event-inscription-tab-participante" hidden={activeTab !== "participante"} className="space-y-4">
            {loadingRegistration ? (
              <Section title="Datos del participante">
                <p className="text-sm text-slate-400">Cargando datos del participante…</p>
              </Section>
            ) : (
              <>
                <Section title="Información personal">
                  <dl className="grid gap-4 sm:grid-cols-2">
                    <Field label="Nombres" value={participantNames} />
                    <Field label="Apellido paterno" value={participantFatherLastName} />
                    <Field label="Apellido materno" value={participantMotherLastName} />
                    <Field label="Documento" value={participantDocument} />
                    <Field label="Fecha de nacimiento" value={participantBirthDate} />
                    <Field label="Género" value={participantGender} />
                    <Field label="Código institucional" value={associateDetail?.identity.institutionalCode ?? row.institutionalCode} />
                    <Field label="Categoría" value={associateDetail?.identity.categoryName ?? row.categoryName ?? row.categoryCode} />
                  </dl>
                </Section>
                <Section title="Contacto">
                  <dl className="grid gap-4 sm:grid-cols-2">
                    <Field label="Correo" value={registration?.email} />
                    <Field label="Correo secundario" value={registration?.secondaryEmail} />
                    <Field label="Teléfono" value={registration?.phone} />
                  </dl>
                </Section>
                <Section title="Información profesional">
                  <dl className="grid gap-4 sm:grid-cols-2">
                    <Field label="Empresa / institución" value={registration?.companyName} />
                    <Field label="RUC de la empresa" value={registration?.companyTaxId} />
                    <Field label="Cargo / puesto" value={registration?.positionName} />
                    <Field label="Correo laboral" value={registration?.workEmail} />
                    <Field label="Teléfono laboral" value={registration?.workPhone} />
                    <Field label="Dirección laboral" value={registration?.workAddress} />
                  </dl>
                </Section>
                <Section title="Ubicación">
                  <dl className="grid gap-4 sm:grid-cols-2">
                    <Field label="Dirección" value={registration?.address} />
                    <Field label="Departamento" value={registration?.department} />
                    <Field label="Provincia" value={registration?.province} />
                    <Field label="Distrito" value={registration?.district} />
                    <Field label="País" value={registration?.country} />
                  </dl>
                </Section>
              </>
            )}
          </div>

          <div role="tabpanel" id="event-inscription-panel-facturacion" aria-labelledby="event-inscription-tab-facturacion" hidden={activeTab !== "facturacion"} className="space-y-4">
            {loadingRegistration ? (
              <Section title="Facturación">
                <p className="text-sm text-slate-400">Cargando datos de facturación…</p>
              </Section>
            ) : (
              <>
                <Section title="Facturación">
                  {billing ? (
                    <dl className="grid gap-4 sm:grid-cols-2">
                      <Field label="Tipo de comprobante" value={receiptTypeLabel(billing.receiptType)} />
                      <Field label="Razón social" value={billing.businessName} />
                      <Field label="Documento" value={billingDocument} />
                      <Field label="Dirección fiscal" value={billing.billingAddress} />
                      <Field label="Contacto" value={billing.billingContact} />
                      <Field label="Correo" value={billing.billingEmail} />
                    </dl>
                  ) : (
                    <p className="text-sm italic text-slate-400">No registrado.</p>
                  )}
                </Section>
                {payment ? (
                  <Section title={paymentSourceLabel ?? "Pago"}>
                    <dl className="grid gap-4 sm:grid-cols-2">
                      {paymentMethodLabel(payment.method) ? <Field label="Tipo de pago" value={paymentMethodLabel(payment.method)} /> : null}
                      {payment.source === "PASARELA" && payment.brand ? <Field label="Marca" value={payment.brand} /> : null}
                      {payment.source === "PASARELA" && payment.maskedCard ? <Field label="Tarjeta" value={payment.maskedCard} /> : null}
                      {(payment.reference ?? payment.transactionId) ? <Field label={payment.source === "MANUAL" ? "N.º de operación / referencia" : "Referencia"} value={payment.reference ?? payment.transactionId} /> : null}
                      {payment.source === "PASARELA" && payment.authorizationCode ? <Field label="Código de autorización" value={payment.authorizationCode} /> : null}
                      {payment.paidAt ? <Field label="Fecha de pago" value={formatDateTime(payment.paidAt)} /> : null}
                      {payment.totalAmount ? <Field label="Importe total" value={formatMoney(payment.totalAmount, paymentCurrency)} /> : null}
                      {payment.registrationAmount ? <Field label="Importe de inscripción" value={formatMoney(payment.registrationAmount, paymentCurrency)} /> : null}
                      {payment.membershipFeeAmount ? <Field label="Cuota de afiliación" value={formatMoney(payment.membershipFeeAmount, paymentCurrency)} /> : null}
                      {payment.source === "MANUAL" && payment.comment ? <Field label="Comentario" value={payment.comment} /> : null}
                    </dl>
                    {payment.source === "MANUAL" ? (
                      <div className="mt-5 border-t border-slate-100 pt-4">
                        <p className="text-[11px] font-medium text-slate-400">Comprobante de pago manual</p>
                        {proofUrl ? (
                          <div className="mt-2 space-y-2">
                            {proofIsImage ? (
                              <a href={proofUrl} target="_blank" rel="noopener noreferrer" className="block w-fit">
                                <img src={proofUrl} alt={payment.proof?.fileName ?? "Comprobante de pago manual"} loading="lazy" className="max-h-72 w-auto max-w-full rounded-lg border border-slate-200 object-contain" />
                              </a>
                            ) : null}
                            <a href={proofUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-xs font-medium text-[#a67c00] hover:underline">
                              Ver comprobante{payment.proof?.fileName ? ` · ${payment.proof.fileName}` : ""}
                            </a>
                          </div>
                        ) : (
                          <p className="mt-1 text-sm italic text-slate-400">Sin comprobante adjunto.</p>
                        )}
                      </div>
                    ) : null}
                  </Section>
                ) : null}
              </>
            )}
          </div>

          <div role="tabpanel" id="event-inscription-panel-orden" aria-labelledby="event-inscription-tab-orden" hidden={activeTab !== "orden"} className="space-y-4">
            <Section title="Orden y pagos">
              {payment ? (
                <>
                  <dl className="grid gap-4 sm:grid-cols-2">
                    <Field label="Orden" value={`#${payment.id}`} />
                    <Field label="Estado" value={<Badge className="border-emerald-200 bg-emerald-50 text-emerald-700">Pagado</Badge>} />
                    {paymentOrderMethodLabel(payment) ? <Field label="Método de pago" value={paymentOrderMethodLabel(payment)} /> : null}
                    {payment.maskedCard ? <Field label="Tarjeta" value={payment.maskedCard} /> : null}
                    {payment.brand ? <Field label="Marca" value={payment.brand} /> : null}
                    {(payment.transactionId ?? payment.reference) ? <Field label="Referencia" value={payment.transactionId ?? payment.reference} /> : null}
                    {payment.authorizationCode ? <Field label="Autorización" value={payment.authorizationCode} /> : null}
                    {payment.createdAt ? <Field label="Creada" value={formatDateTime(payment.createdAt)} /> : null}
                  </dl>
                  <table className="mt-5 w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-[10px] font-semibold uppercase tracking-widest text-slate-400">
                        <th className="py-2 pr-3 font-semibold">Concepto</th>
                        <th className="py-2 text-right font-semibold">Importe</th>
                      </tr>
                    </thead>
                    <tbody>
                      {payment.registrationAmount ? (
                        <tr className="border-b border-slate-100">
                          <td className="py-3 pr-3 text-slate-700">Inscripción · {row.year}</td>
                          <td className="py-3 text-right tabular-nums text-slate-800">{formatMoney(payment.registrationAmount, paymentCurrency)}</td>
                        </tr>
                      ) : !payment.membershipFeeAmount && payment.totalAmount ? (
                        <tr className="border-b border-slate-100">
                          <td className="py-3 pr-3 text-slate-700">Inscripción · {row.year}</td>
                          <td className="py-3 text-right tabular-nums text-slate-800">{formatMoney(payment.totalAmount, paymentCurrency)}</td>
                        </tr>
                      ) : null}
                      {payment.membershipFeeAmount ? (
                        <tr className="border-b border-slate-100">
                          <td className="py-3 pr-3 text-slate-700">Cuota de afiliación</td>
                          <td className="py-3 text-right tabular-nums text-slate-800">{formatMoney(payment.membershipFeeAmount, paymentCurrency)}</td>
                        </tr>
                      ) : null}
                      <tr>
                        <td className="py-3 pr-3 text-sm font-semibold text-slate-800">Total</td>
                        <td className="py-3 text-right text-sm font-semibold tabular-nums text-[#a67c00]">{payment.totalAmount ? formatMoney(payment.totalAmount, paymentCurrency) : "No registrado"}</td>
                      </tr>
                    </tbody>
                  </table>
                </>
              ) : (
                <p className="text-sm italic text-slate-400">Aún no se ha generado una orden para esta inscripción.</p>
              )}
            </Section>
          </div>

          <div role="tabpanel" id="event-inscription-panel-sincronizacion" aria-labelledby="event-inscription-tab-sincronizacion" hidden={activeTab !== "sincronizacion"} className="space-y-4">
            <Section title="Sincronización SIE">
              <dl className="grid gap-4 sm:grid-cols-2">
                <Field label="Estado de sincronización" value={<Badge className={inscriptionSyncTone(row)}>{inscriptionSyncLabel(row)}</Badge>} />
                <Field label="Presencia en última sincronización" value={row.isPresentInLastSuccessfulSync ? "Vigente" : "Ausente"} />
                <Field label="Última sincronización" value={formatDateTime(row.lastSeenAt)} />
                <Field label="Referencia SIE" value={sieReference} />
                <Field label="Origen" value={row.provider} />
                <Field label="Contrato financiero" value={v2 ? "v2" : "v1"} />
              </dl>
            </Section>
          </div>
        </div>

        <footer className="flex justify-end border-t border-slate-100 bg-white px-6 py-3.5">
          <button type="button" onClick={onClose} className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-600 transition hover:bg-slate-50">Cerrar</button>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
