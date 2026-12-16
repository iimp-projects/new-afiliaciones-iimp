"use client";

import { useCallback, useEffect, useState } from "react";
import { CreditCard, Search } from "lucide-react";
import type { QuotaAssociateRow } from "../Models/QuotaAdmin";
import { QuotaPaymentModal } from "./QuotaPaymentModal";
import { formatNumber } from "./quotaUi";

export function AdminConsultarView({ canManageQuotas, initialRestoreReference }: { canManageQuotas: boolean; initialRestoreReference?: string }) {
  const [search, setSearch] = useState("");
  const [rows, setRows] = useState<QuotaAssociateRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [restoreNotice, setRestoreNotice] = useState<{ tone: "ok" | "pending" | "error"; message: string } | null>(null);
  const [selectedPersonId, setSelectedPersonId] = useState<number | null>(null);

  useEffect(() => {
    if (!initialRestoreReference) return;
    let active = true;
    void fetch(`/api/payments/restore?payment_restore=${encodeURIComponent(initialRestoreReference)}`, { credentials: "include", cache: "no-store" })
      .then(async (response) => ({ ok: response.ok, body: await response.json().catch(() => null) }))
      .then(({ ok, body }) => {
        if (!active) return;
        const quotaPayment = body?.quotaPayment as { personId?: number; status?: string; recoveryPending?: boolean; message?: string } | undefined;
        if (!ok || !quotaPayment) {
          setRestoreNotice({ tone: "error", message: body?.message ?? "No se pudo restaurar el resultado del pago." });
          return;
        }
        setRestoreNotice({
          tone: quotaPayment.status === "PAID" && !quotaPayment.recoveryPending ? "ok" : quotaPayment.status === "FAILED" ? "error" : "pending",
          message: quotaPayment.message ?? "Estado del pago recuperado.",
        });
        if (quotaPayment.personId) setSelectedPersonId(quotaPayment.personId);
      })
      .catch(() => { if (active) setRestoreNotice({ tone: "error", message: "No se pudo restaurar el resultado del pago." }); });
    return () => { active = false; };
  }, [initialRestoreReference]);

  const runSearch = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ page: "1", pageSize: "10", concept: "CUOTA" });
      if (search.trim()) params.set("search", search.trim());
      const response = await fetch(`/api/afiliaciones/quotas/associates?${params.toString()}`, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.message ?? "No se pudo buscar asociados.");
      setRows((body.data ?? []) as QuotaAssociateRow[]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo buscar asociados.");
    } finally {
      setLoading(false);
    }
  }, [search]);

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h1 className="text-2xl font-black tracking-tight text-[#172A45]">Consultar</h1>
        <p className="mt-1 text-sm text-slate-500">Localiza asociados existentes por nombre, documento o código institucional para gestionar sus cuotas sin crear una nueva postulación.</p>
        <form className="mt-4 flex flex-col gap-2 sm:flex-row" onSubmit={(event) => { event.preventDefault(); void runSearch(); }}>
          <input aria-label="Buscar asociado" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Nombre, documento o código institucional" className="h-10 flex-1 rounded-xl border border-slate-300 px-3 text-sm outline-none focus:border-[#C5A059]" />
          <button type="submit" disabled={loading} className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-[#172A45] px-5 text-sm font-bold text-white hover:bg-[#22395b] disabled:opacity-50"><Search size={15} /> {loading ? "Buscando…" : "Buscar"}</button>
        </form>
      </section>
      {restoreNotice && <p role="status" className={`rounded-xl border p-3 text-sm font-medium ${restoreNotice.tone === "ok" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : restoreNotice.tone === "pending" ? "border-amber-200 bg-amber-50 text-amber-800" : "border-rose-200 bg-rose-50 text-rose-700"}`}>{restoreNotice.message}</p>}
      {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 px-4 py-3 text-xs font-bold text-slate-500">{formatNumber(rows.length)} asociado(s) en esta página</div>
        {rows.length === 0 ? <p className="p-8 text-center text-sm text-slate-500">Realiza una búsqueda para consultar asociados existentes.</p> : (
          <div className="divide-y divide-slate-100">
            {rows.map((row) => (
              <div key={row.personId} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-[#172A45]">{row.fullName}</p>
                  <p className="text-xs text-slate-500">{row.institutionalCode ?? "Sin código"} · {row.documentType} {row.documentNumber ?? "—"}</p>
                </div>
                <div className="text-right text-xs text-slate-500"><p className="font-bold text-slate-700">{formatNumber(row.pendienteCount)} pendiente(s)</p><p>Próx. cuota: {row.nextPaymentYear ?? "—"}</p></div>
                <button type="button" disabled={!canManageQuotas} onClick={() => setSelectedPersonId(row.personId)} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#172A45] px-3 text-xs font-semibold text-white hover:bg-[#22395b] disabled:opacity-40"><CreditCard size={14} /> Gestionar cuotas</button>
              </div>
            ))}
          </div>
        )}
      </section>
      {selectedPersonId != null && <QuotaPaymentModal personId={selectedPersonId} onClose={() => setSelectedPersonId(null)} canManage={canManageQuotas} />}
    </div>
  );
}
