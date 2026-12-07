"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, RefreshCw, Scale, Upload } from "lucide-react";
import { toast } from "sonner";
import { DataManagementShell } from "@/modules/shared/Components/DataManagement/DataManagementShell";
import { DataTable, type DataTableColumn } from "@/modules/shared/Components/DataManagement/DataTable";
import { DataEmptyState } from "@/modules/shared/Components/DataManagement/DataEmptyState";
import { DataLoadingState } from "@/modules/shared/Components/DataManagement/DataLoadingState";
import type { FinancialBackfillExecution, FinancialBackfillPreview } from "../Models/QuotaFinancialBackfill";
import type { FinancialReconciliationReport } from "../Services/QuotaFinancialReconciliationService";
import type { FinancialCurrencySummary, QuotaFinancialSummary } from "../Services/QuotaFinancialSummaryService";
import { formatMoney, formatNumber } from "./quotaUi";

type Access = { enabled: boolean; canReconcile: boolean; canBackfill: boolean; canExecute: boolean };

const CLASS_LABELS: Record<string, string> = {
  MATCH: "Coinciden",
  FINANCIAL_DATA_PENDING: "Datos pendientes",
  MISSING_IN_SOURCE: "Faltan en origen",
  MISSING_IN_TARGET: "Faltan en Afiliaciones",
  AMOUNT_MISMATCH: "Importe distinto",
  PAID_AMOUNT_MISMATCH: "Abonado distinto",
  BALANCE_MISMATCH: "Saldo distinto",
  PERIOD_MISMATCH: "Periodo distinto",
  CURRENCY_MISMATCH: "Moneda distinta",
  DOCUMENT_MISMATCH: "Documento distinto",
  FINANCIAL_STATUS_MISMATCH: "Estado financiero distinto",
  IDENTITY_CONFLICT: "Conflicto de identidad",
  INVALID_LEGACY_DATA: "Dato legacy inválido",
};

export function QuotaFinancialReconciliationView({ access }: { access: Access }) {
  const [summary, setSummary] = useState<QuotaFinancialSummary | null>(null);
  const [report, setReport] = useState<FinancialReconciliationReport | null>(null);
  const [preview, setPreview] = useState<FinancialBackfillPreview | null>(null);
  const [execution, setExecution] = useState<FinancialBackfillExecution | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/afiliaciones/quotas/financial/summary", { cache: "no-store" });
      const body = await response.json();
      if (!response.ok || !body.success) throw new Error(body?.message ?? "No se pudo cargar el resumen financiero.");
      setSummary(body.data as QuotaFinancialSummary);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo cargar el resumen financiero.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (access.enabled) void loadSummary(); }, [access.enabled, loadSummary]);

  const run = async (action: "reconcile" | "preview" | "execute") => {
    if (action === "execute" && !window.confirm("Se enriquecerán cuotas locales existentes con datos de SIE v2. ¿Continuar?")) return;
    setRunning(action);
    setError(null);
    try {
      const url = action === "reconcile"
        ? "/api/afiliaciones/quotas/financial/reconciliation?limit=10&offset=0"
        : `/api/afiliaciones/quotas/financial/backfill/${action === "preview" ? "preview" : "execute"}`;
      const response = await fetch(url, action === "reconcile" ? { cache: "no-store" } : {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ limit: 10, offset: 0, allowHistoricalInsert: false }),
      });
      const body = await response.json();
      if (!response.ok || !body.success) throw new Error(body?.message ?? "No se pudo completar la operación.");
      if (action === "reconcile") setReport(body.data as FinancialReconciliationReport);
      if (action === "preview") setPreview(body.data as FinancialBackfillPreview);
      if (action === "execute") {
        setExecution(body.data as FinancialBackfillExecution);
        toast.success("Backfill financiero ejecutado.");
        await loadSummary();
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "No se pudo completar la operación.";
      setError(message);
      toast.error(message);
    } finally {
      setRunning(null);
    }
  };

  const columns: DataTableColumn<FinancialCurrencySummary>[] = [
    { key: "currency", header: "Moneda", width: "80px", render: (row) => <span className="font-bold text-[#1a1c1c]">{row.currency === "USD" ? "US$" : "S/"}</span> },
    { key: "total", header: "Cuotas", align: "right", render: (row) => formatNumber(row.total) },
    { key: "enriched", header: "Enriquecidas v2", align: "right", render: (row) => formatNumber(row.enriched) },
    { key: "original", header: "Importe original", align: "right", render: (row) => <Money value={row.originalTotal} currency={row.currency} /> },
    { key: "paid", header: "Abonado", align: "right", render: (row) => <Money value={row.paidTotal} currency={row.currency} /> },
    { key: "balance", header: "Saldo confiable", align: "right", render: (row) => <Money value={row.reliableBalance} currency={row.currency} /> },
    { key: "paidCount", header: "Pagadas", align: "right", render: (row) => formatNumber(row.paid) },
    { key: "partial", header: "Parciales", align: "right", render: (row) => formatNumber(row.partial) },
    { key: "pending", header: "Pendientes", align: "right", render: (row) => formatNumber(row.pending) },
    { key: "unknown", header: "Desconocidas", align: "right", render: (row) => <span className={row.unknown > 0 ? "font-bold text-amber-700" : ""}>{formatNumber(row.unknown)}</span> },
    { key: "inconsistent", header: "Inconsistentes", align: "right", render: (row) => <span className={row.inconsistent > 0 ? "font-bold text-rose-700" : ""}>{formatNumber(row.inconsistent)}</span> },
    { key: "issues", header: "Con incidencias", align: "right", render: (row) => <span className={row.withIssues > 0 ? "font-bold text-amber-700" : ""}>{formatNumber(row.withIssues)}</span> },
  ];

  return (
    <DataManagementShell
      title="Conciliación financiera"
      description="Compara SIE v2 con el espejo local por SocCod e SocPagIte. No corrige saldos ni documentos automáticamente."
      icon={Scale}
      resultCount={summary?.byCurrency.reduce((total, row) => total + row.enriched, 0) ?? 0}
      resultLabel="cuotas v2"
      headerActions={[
        ...(access.canReconcile ? [{ key: "reconcile", label: "Conciliar", icon: Scale, onClick: () => void run("reconcile"), disabled: running != null }] : []),
        ...(access.canBackfill ? [{ key: "preview", label: "Preview backfill", icon: RefreshCw, onClick: () => void run("preview"), disabled: running != null }] : []),
        ...(access.canExecute ? [{ key: "execute", label: "Ejecutar backfill", icon: Upload, onClick: () => void run("execute"), disabled: running != null }] : []),
      ]}
    >
      <div className="space-y-4">
        {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-800">{error}</div>}
        {loading ? <DataLoadingState rows={4} /> : !summary || summary.byCurrency.length === 0 ? (
          <DataEmptyState title="Sin datos financieros v2" description="Aún no hay cuotas enriquecidas con el contrato v2. Ejecuta un backfill controlado para habilitar el resumen." />
        ) : (
          <DataTable data={summary.byCurrency} columns={columns} rowKey={(row) => row.currency} minWidth="1180px" compact emptyState={<DataEmptyState title="Sin datos" description="No hay cuotas para resumir." />} />
        )}

        <p className="text-[11px] text-[#827568]">Los totales de saldo excluyen cuotas con saldo inconsistente. Las cuotas v1 sin enriquecer se muestran como desconocidas; no se asume cero.</p>

        {report && (
          <section className="rounded-2xl border border-[#E4E2E0] bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><h3 className="text-sm font-semibold text-[#1a1c1c]">Resultado de conciliación</h3><p className="mt-0.5 text-[11px] text-[#827568]">{report.processedCodes} de {report.totalCodes} códigos procesados · {report.matchingCodes} sin diferencias</p></div>
              {report.codesWithDifferences === 0 ? <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[10px] font-bold text-emerald-700"><CheckCircle2 size={12} /> Sin diferencias</span> : <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10px] font-bold text-amber-800"><AlertTriangle size={12} /> {report.codesWithDifferences} con diferencias</span>}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {Object.entries(report.totals).filter(([, value]) => value > 0).map(([key, value]) => <Stat key={key} label={CLASS_LABELS[key] ?? key} value={value} />)}
            </div>
            {report.issues.length > 0 && <ul className="mt-3 max-h-32 space-y-1 overflow-y-auto text-[11px] text-amber-800">{report.issues.slice(0, 20).map((issue, index) => <li key={`${issue.code}-${index}`}>{issue.code} · {issue.socCod ?? "—"} · {issue.message}</li>)}</ul>}
          </section>
        )}

        {preview && (
          <section className="rounded-2xl border border-[#E4E2E0] bg-white p-4 shadow-sm">
            <h3 className="text-sm font-semibold text-[#1a1c1c]">Preview de backfill</h3>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat label="Códigos" value={preview.totalCodes} />
              <Stat label="Cuotas encontradas" value={preview.quotasFound} />
              <Stat label="Enriquecibles" value={preview.quotasEnrichable} tone="text-amber-700" />
              <Stat label="Ya coinciden" value={preview.quotasMatched} tone="text-emerald-700" />
              <Stat label="Insertables" value={preview.quotasInsertable} />
              <Stat label="Ambiguas" value={preview.quotasAmbiguous} tone={preview.quotasAmbiguous > 0 ? "text-rose-700" : undefined} />
              <Stat label="Faltan en Afiliaciones" value={preview.quotasMissingInTarget} />
              <Stat label="Faltan en origen" value={preview.quotasMissingInSource} />
            </div>
            {preview.issues.length > 0 && <ul className="mt-3 max-h-32 space-y-1 overflow-y-auto text-[11px] text-amber-800">{preview.issues.slice(0, 20).map((issue, index) => <li key={`${issue.code}-${index}`}>{issue.code} · {issue.socCod ?? "—"} · {issue.message}</li>)}</ul>}
          </section>
        )}

        {execution && (
          <section className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 shadow-sm">
            <h3 className="text-sm font-semibold text-emerald-900">Backfill ejecutado</h3>
            <p className="mt-1 text-[11px] text-emerald-800">Corrida #{execution.runId} · {execution.status} · {execution.processedCodes}/{execution.totalCodes} códigos</p>
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat label="Enriquecidas" value={execution.quotasEnriched} />
              <Stat label="Insertadas" value={execution.quotasInserted} />
              <Stat label="Coinciden" value={execution.quotasMatched} />
              <Stat label="Incidencias" value={execution.issues.length} tone={execution.issues.length > 0 ? "text-amber-700" : undefined} />
            </div>
          </section>
        )}
      </div>
    </DataManagementShell>
  );
}

function Money({ value, currency }: { value: string | null; currency: string }) {
  if (value == null) return <span className="text-[11px] text-slate-400">Dato no disponible</span>;
  return <span className="tabular-nums text-[#1a1c1c]">{formatMoney(value, currency === "USD" ? "US$" : "S/")}</span>;
}

function Stat({ label, value, tone = "text-[#1a1c1c]" }: { label: string; value: number; tone?: string }) {
  return <div className="rounded-xl border border-[#E4E2E0] bg-white px-3 py-2"><p className="text-[10px] font-bold uppercase tracking-wide text-[#827568]">{label}</p><p className={`mt-0.5 text-lg font-semibold tabular-nums ${tone}`}>{formatNumber(value)}</p></div>;
}
