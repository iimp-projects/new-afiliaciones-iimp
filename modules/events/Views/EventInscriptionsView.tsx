"use client";

import { useCallback, useEffect, useState } from "react";
import { Cloud, Download, Eye, Loader2, RefreshCcw } from "lucide-react";
import { DataEmptyState } from "@/modules/shared/Components/DataManagement/DataEmptyState";
import { DataFilterBar, type DataFilterDefinition } from "@/modules/shared/Components/DataManagement/DataFilterBar";
import { DataManagementShell, type DataManagementHeaderAction } from "@/modules/shared/Components/DataManagement/DataManagementShell";
import { DataPagination } from "@/modules/shared/Components/DataManagement/DataPagination";
import { DataTable, type DataTableColumn } from "@/modules/shared/Components/DataManagement/DataTable";
import type { QuotaHistoryRow } from "@/modules/afiliaciones/quotas/Models/QuotaAdmin";
import { accountingStatusLabel, accountingStatusTone, formatDate } from "@/modules/afiliaciones/quotas/Components/quotaUi";
import { buildInscriptionExportParams, buildInscriptionHistoryParams, displayHistoryAmount } from "../Utils/eventQueries";
import { EventInscriptionDetailModal } from "../Components/EventInscriptionDetailModal";
import { EventSieIntegrationModal } from "../Components/EventSieIntegrationModal";

type HistoryResponse = { success: boolean; data: QuotaHistoryRow[]; meta: { page: number; pageSize: number; total: number; totalPages: number } };

const EMPTY_FILTERS: Record<string, string> = {
  search: "",
  year: "",
  accountingStatus: "",
  currency: "",
  category: "",
};

const ACCOUNTING_OPTIONS = [
  { value: "FACTURADO", label: "Facturado" },
  { value: "PENDIENTE", label: "Pendiente" },
];

const CURRENCY_OPTIONS = [
  { value: "S/", label: "Soles (S/)" },
  { value: "US$", label: "Dólares (US$)" },
];

export function EventInscriptionsView({ canExport, canRetrySie }: { canExport: boolean; canRetrySie: boolean }) {
  const [rows, setRows] = useState<QuotaHistoryRow[]>([]);
  const [meta, setMeta] = useState({ page: 1, pageSize: 10, total: 0, totalPages: 0 });
  const [filters, setFilters] = useState<Record<string, string>>(EMPTY_FILTERS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [detailRow, setDetailRow] = useState<QuotaHistoryRow | null>(null);
  const [sieRow, setSieRow] = useState<QuotaHistoryRow | null>(null);

  const load = useCallback(async (signal: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const params = buildInscriptionHistoryParams(filters, meta.page, meta.pageSize);
      const response = await fetch(`/api/afiliaciones/quotas/history?${params.toString()}`, { signal, cache: "no-store" });
      const body = (await response.json()) as HistoryResponse;
      if (!response.ok || !body.success) throw new Error("history");
      setRows(body.data ?? []);
      setMeta((current) => ({ ...current, ...(body.meta ?? {}), page: body.meta?.page ?? current.page, pageSize: body.meta?.pageSize ?? current.pageSize, total: body.meta?.total ?? 0, totalPages: body.meta?.totalPages ?? 1 }));
    } catch (cause) {
      if ((cause as Error)?.name !== "AbortError") setError("No pudimos cargar las inscripciones. Inténtalo nuevamente.");
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [filters, meta.page, meta.pageSize]);

  useEffect(() => {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => { void load(controller.signal); }, 500);
    return () => {
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [load]);

  const totalPages = Math.max(1, meta.totalPages || Math.ceil(meta.total / meta.pageSize));

  const exportExcel = async () => {
    if (exporting) return;
    setExporting(true);
    setError("");
    try {
      const params = buildInscriptionExportParams(filters);
      const response = await fetch(`/api/afiliaciones/quotas/export.xlsx?${params.toString()}`);
      if (!response.ok) throw new Error("export");
      const blob = await response.blob();
      const disposition = response.headers.get("Content-Disposition") ?? "";
      const filename = disposition.match(/filename="?([^"]+)"?/)?.[1] ?? `Inscripciones_${new Date().toISOString().slice(0, 10)}.xlsx`;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch {
      setError("No se pudo exportar el Excel de inscripciones.");
    } finally {
      setExporting(false);
    }
  };

  const primaryFilters: DataFilterDefinition[] = [
    { key: "search", type: "search", placeholder: "Nombre, código, documento o correo" },
    { key: "year", type: "search", label: "Año", placeholder: "Año de la inscripción" },
    { key: "accountingStatus", type: "select", placeholder: "Todos los estados", options: ACCOUNTING_OPTIONS },
  ];

  const advancedFilters: DataFilterDefinition[] = [
    { key: "category", type: "search", label: "Categoría", placeholder: "Código o nombre de categoría" },
    { key: "currency", type: "select", label: "Moneda", placeholder: "Todas las monedas", options: CURRENCY_OPTIONS },
  ];

  const columns: DataTableColumn<QuotaHistoryRow>[] = [
    { key: "n", header: "#", align: "right", width: "52px", render: (row) => <span className="text-sm font-normal text-slate-400">{rows.findIndex((entry) => entry.id === row.id) + 1 + (meta.page - 1) * meta.pageSize}</span> },
    { key: "code", header: "Código", width: "84px", render: (row) => <span className="whitespace-nowrap text-sm font-normal text-slate-700">{row.institutionalCode ?? "—"}</span> },
    { key: "participant", header: "Participante", minWidth: "220px", render: (row) => <button type="button" onClick={() => setDetailRow(row)} className="text-left"><span className="block text-sm font-normal uppercase text-slate-800 hover:text-[#a67c00]">{row.personName ?? "Sin nombre"}</span></button> },
    { key: "document", header: "Documento", minWidth: "140px", render: (row) => <span className="text-sm font-normal text-slate-700">{[row.documentType, row.documentNumber].filter(Boolean).join(" ") || "—"}</span> },
    { key: "period", header: "Año", width: "48px", render: (row) => <span className="whitespace-nowrap text-sm font-normal text-slate-700">{row.year}</span> },
    { key: "amount", header: "Importe", align: "right", width: "92px", render: (row) => <span className="whitespace-nowrap text-sm font-normal tabular-nums text-slate-800">{displayHistoryAmount(row)}</span> },
    { key: "accounting", header: "Estado contable", minWidth: "110px", render: (row) => <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-sm font-normal ${accountingStatusTone(row.accountingStatus)}`}>{accountingStatusLabel(row.accountingStatus)}</span> },
    { key: "paymentSource", header: "Tipo de pago", width: "92px", render: (row) => <span className="whitespace-nowrap text-sm font-normal text-slate-700">{row.paymentSource === "MANUAL" ? "Manual" : row.paymentSource === "PASARELA" ? "Pasarela" : "—"}</span> },
    { key: "paid", header: "Pago reportado", minWidth: "100px", render: (row) => <span className="whitespace-nowrap text-sm font-normal text-slate-500">{formatDate(row.paidAt)}</span> },
    { key: "receipt", header: "Comprobante", minWidth: "100px", render: (row) => <span className="whitespace-nowrap text-sm font-normal text-slate-500">{row.receiptSerie || row.receiptNumber ? `${row.receiptSerie ?? ""} ${row.receiptNumber ?? ""}`.trim() : "—"}</span> },
    { key: "actions", header: "Acciones", align: "center", width: "104px", render: (row) => <div className="inline-flex items-center gap-1"><button type="button" title="Ver detalle de la inscripción" aria-label="Ver detalle de la inscripción" onClick={() => setDetailRow(row)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-[#a67c00]"><Eye size={16} /></button><button type="button" title="Ver integración SIE" aria-label="Ver integración SIE" disabled={!row.personId} onClick={() => setSieRow(row)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-[#a67c00] disabled:cursor-not-allowed disabled:opacity-30"><Cloud size={16} /></button></div> },
  ];

  const headerActions: DataManagementHeaderAction[] = canExport ? [{ key: "export", label: exporting ? "Generando..." : "Exportar Excel", icon: exporting ? Loader2 : Download, onClick: () => void exportExcel(), disabled: exporting, tooltip: "Exporta las inscripciones con los filtros aplicados." }] : [];
  const hasFilters = Object.values(filters).some(Boolean);
  const updateFilters = (next: Record<string, string>) => { setFilters(next); setMeta((current) => ({ ...current, page: 1 })); };
  const clearFilters = () => { setFilters(EMPTY_FILTERS); setMeta((current) => ({ ...current, page: 1 })); };

  return <DataManagementShell title="Inscripciones" description="Consulta y gestión de las inscripciones a los eventos del IIMP." resultCount={meta.total} compactSpacing headerActions={headerActions} filters={
    <DataFilterBar primaryFilters={primaryFilters} advancedFilters={advancedFilters} values={filters} onChange={updateFilters} onApply={() => setMeta((current) => ({ ...current, page: 1 }))} onClear={clearFilters} loading={loading} autoApply />
  }>
    {error ? <div className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-700"><span>{error}</span><button type="button" onClick={() => void load(new AbortController().signal)} className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-rose-700 shadow-sm"><RefreshCcw size={13} /> Reintentar</button></div> : null}
    <DataTable data={rows} columns={columns} rowKey={(row) => row.id} loading={loading} minWidth="960px" compact emptyState={<DataEmptyState title="No se encontraron inscripciones" description={hasFilters ? "Ajusta los filtros para ampliar la búsqueda." : "Aún no hay inscripciones registradas para los eventos del IIMP."} action={hasFilters ? <button type="button" onClick={clearFilters} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50"><RefreshCcw size={15} /> Limpiar filtros</button> : undefined} />} />
    <DataPagination page={meta.page} pageSize={meta.pageSize} total={meta.total} totalPages={totalPages} onPageChange={(next) => setMeta((current) => ({ ...current, page: next }))} onPageSizeChange={(next) => setMeta((current) => ({ ...current, page: 1, pageSize: next }))} pageSizeOptions={[10, 20, 50]} className="mt-3" divider={false} />

    <EventInscriptionDetailModal row={detailRow} onClose={() => setDetailRow(null)} />
    <EventSieIntegrationModal row={sieRow} canRetry={canRetrySie} onClose={() => setSieRow(null)} />
  </DataManagementShell>;
}
