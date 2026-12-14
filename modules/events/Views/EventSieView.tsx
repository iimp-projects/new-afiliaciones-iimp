"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Eye, RefreshCcw } from "lucide-react";
import { DataEmptyState } from "@/modules/shared/Components/DataManagement/DataEmptyState";
import { DataFilterBar, type DataFilterDefinition } from "@/modules/shared/Components/DataManagement/DataFilterBar";
import { DataManagementShell } from "@/modules/shared/Components/DataManagement/DataManagementShell";
import { DataPagination } from "@/modules/shared/Components/DataManagement/DataPagination";
import { DataTable, type DataTableColumn } from "@/modules/shared/Components/DataManagement/DataTable";
import type { QuotaHistoryRow } from "@/modules/afiliaciones/quotas/Models/QuotaAdmin";
import { buildSieHistoryParams, displayHistoryAmount, inscriptionSyncLabel, inscriptionSyncTone } from "../Utils/eventQueries";
import { EventInscriptionDetailModal } from "../Components/EventInscriptionDetailModal";

type HistoryResponse = { success: boolean; data: QuotaHistoryRow[]; meta: { page: number; pageSize: number; total: number; totalPages: number } };

const EMPTY_FILTERS: Record<string, string> = {
  search: "",
  year: "",
  includeAbsent: "",
  financialStatus: "",
  category: "",
  currency: "",
};

const SYNC_SCOPE_OPTIONS = [
  { value: "true", label: "Todas (incluye ausentes)" },
];

const FINANCIAL_OPTIONS = [
  { value: "WITH_INFO", label: "Con información" },
  { value: "NO_INFO", label: "Sin información" },
  { value: "NOT_FOUND", label: "Pendiente de verificación" },
  { value: "FAILED", label: "Error de sincronización" },
  { value: "WITH_INCIDENCES", label: "Con incidencias" },
];

const CURRENCY_OPTIONS = [
  { value: "S/", label: "Soles (S/)" },
  { value: "US$", label: "Dólares (US$)" },
];

export function EventSieView({ integrationAvailable }: { integrationAvailable: boolean }) {
  const [rows, setRows] = useState<QuotaHistoryRow[]>([]);
  const [meta, setMeta] = useState({ page: 1, pageSize: 10, total: 0, totalPages: 0 });
  const [filters, setFilters] = useState<Record<string, string>>(EMPTY_FILTERS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [detailRow, setDetailRow] = useState<QuotaHistoryRow | null>(null);

  const load = useCallback(async (signal: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const params = buildSieHistoryParams(filters, meta.page, meta.pageSize);
      const response = await fetch(`/api/afiliaciones/quotas/history?${params.toString()}`, { signal, cache: "no-store" });
      const body = (await response.json()) as HistoryResponse;
      if (!response.ok || !body.success) throw new Error("sie");
      setRows(body.data ?? []);
      setMeta((current) => ({ ...current, ...(body.meta ?? {}), page: body.meta?.page ?? current.page, pageSize: body.meta?.pageSize ?? current.pageSize, total: body.meta?.total ?? 0, totalPages: body.meta?.totalPages ?? 1 }));
    } catch (cause) {
      if ((cause as Error)?.name !== "AbortError") setError("No pudimos cargar la integración SIE. Inténtalo nuevamente.");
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

  const primaryFilters: DataFilterDefinition[] = [
    { key: "search", type: "search", placeholder: "Nombre, código o documento" },
    { key: "year", type: "search", label: "Año", placeholder: "Año de la inscripción" },
    { key: "includeAbsent", type: "select", placeholder: "Sincronizadas", options: SYNC_SCOPE_OPTIONS },
  ];

  const advancedFilters: DataFilterDefinition[] = [
    { key: "financialStatus", type: "select", label: "Estado de sincronización", placeholder: "Todos los estados", options: FINANCIAL_OPTIONS },
    { key: "category", type: "search", label: "Categoría", placeholder: "Código o nombre de categoría" },
    { key: "currency", type: "select", label: "Moneda", placeholder: "Todas las monedas", options: CURRENCY_OPTIONS },
  ];

  const columns: DataTableColumn<QuotaHistoryRow>[] = [
    { key: "n", header: "#", align: "right", width: "52px", render: (row) => <span className="text-sm font-normal text-slate-400">{rows.findIndex((entry) => entry.id === row.id) + 1 + (meta.page - 1) * meta.pageSize}</span> },
    { key: "code", header: "Código", width: "84px", render: (row) => <span className="whitespace-nowrap text-sm font-normal text-slate-700">{row.institutionalCode ?? "—"}</span> },
    { key: "participant", header: "Participante", minWidth: "220px", render: (row) => <button type="button" onClick={() => setDetailRow(row)} className="text-left"><span className="block text-sm font-normal text-slate-800 hover:text-[#a67c00]">{row.personName ?? "Sin nombre"}</span></button> },
    { key: "document", header: "Documento", minWidth: "140px", render: (row) => <span className="text-sm font-normal text-slate-700">{[row.documentType, row.documentNumber].filter(Boolean).join(" ") || "—"}</span> },
    { key: "reference", header: "Referencia SIE", minWidth: "120px", render: (row) => <span className="whitespace-nowrap text-sm font-normal text-slate-600">{row.socCod ? `${row.socCod}${row.socPagIte != null ? ` · ${row.socPagIte}` : ""}` : row.quotaNumber ?? "—"}</span> },
    { key: "period", header: "Año", width: "48px", render: (row) => <span className="whitespace-nowrap text-sm font-normal text-slate-700">{row.year}</span> },
    { key: "concept", header: "Concepto", width: "96px", render: () => <span className="text-sm font-normal text-slate-700">Inscripción</span> },
    { key: "amount", header: "Importe", align: "right", width: "92px", render: (row) => <span className="whitespace-nowrap text-sm font-normal tabular-nums text-slate-800">{displayHistoryAmount(row)}</span> },
    { key: "sync", header: "Estado de sincronización", minWidth: "160px", render: (row) => <span className={`inline-flex whitespace-nowrap rounded-full border px-2 py-0.5 text-sm font-normal ${inscriptionSyncTone(row)}`}>{inscriptionSyncLabel(row)}</span> },
    { key: "actions", header: "Acciones", align: "center", width: "84px", render: (row) => <div className="inline-flex items-center gap-1"><button type="button" title="Ver detalle de la inscripción" aria-label="Ver detalle de la inscripción" onClick={() => setDetailRow(row)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-[#a67c00]"><Eye size={16} /></button>{!row.isPresentInLastSuccessfulSync || row.financialStatus === "DESCONOCIDA" ? <button type="button" title="Ver incidencia" aria-label="Ver incidencia" onClick={() => setDetailRow(row)} className="rounded-lg p-2 text-amber-600 hover:bg-amber-50"><AlertTriangle size={16} /></button> : null}</div> },
  ];

  const hasFilters = Object.values(filters).some(Boolean);
  const updateFilters = (next: Record<string, string>) => { setFilters(next); setMeta((current) => ({ ...current, page: 1 })); };
  const clearFilters = () => { setFilters(EMPTY_FILTERS); setMeta((current) => ({ ...current, page: 1 })); };

  return <DataManagementShell title="SIE" description="Consulta y gestión de la integración de inscripciones de eventos con el sistema institucional." resultCount={meta.total} compactSpacing filters={
    <DataFilterBar primaryFilters={primaryFilters} advancedFilters={advancedFilters} values={filters} onChange={updateFilters} onApply={() => setMeta((current) => ({ ...current, page: 1 }))} onClear={clearFilters} loading={loading} autoApply />
  }>
    {!integrationAvailable ? <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-semibold text-amber-800">La integración con el sistema institucional no se encuentra habilitada actualmente.</div> : null}
    {error ? <div className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-700"><span>{error}</span><button type="button" onClick={() => void load(new AbortController().signal)} className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-rose-700 shadow-sm"><RefreshCcw size={13} /> Reintentar</button></div> : null}
    <DataTable data={rows} columns={columns} rowKey={(row) => row.id} loading={loading} minWidth="1040px" emptyState={<DataEmptyState title="No se encontraron inscripciones" description={hasFilters ? "Ajusta los filtros para ampliar la búsqueda." : "Aún no hay inscripciones con información de sincronización institucional."} action={hasFilters ? <button type="button" onClick={clearFilters} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50"><RefreshCcw size={15} /> Limpiar filtros</button> : undefined} />} />
    <DataPagination page={meta.page} pageSize={meta.pageSize} total={meta.total} totalPages={totalPages} onPageChange={(next) => setMeta((current) => ({ ...current, page: next }))} onPageSizeChange={(next) => setMeta((current) => ({ ...current, page: 1, pageSize: next }))} pageSizeOptions={[10, 20, 50]} className="mt-3" divider={false} />

    <EventInscriptionDetailModal row={detailRow} initialTab="sincronizacion" onClose={() => setDetailRow(null)} />
  </DataManagementShell>;
}
