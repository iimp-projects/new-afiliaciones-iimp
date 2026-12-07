"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, Ban, Coins, Download, History, Pencil, Plus, RefreshCw, ShieldCheck, Upload } from "lucide-react";
import { AppSelect } from "@/modules/shared/Components/Form";
import { DataActionMenu, type DataAction } from "@/modules/shared/Components/DataManagement/DataActionMenu";
import { DataEmptyState } from "@/modules/shared/Components/DataManagement/DataEmptyState";
import { DataFilterBar, type DataFilterDefinition } from "@/modules/shared/Components/DataManagement/DataFilterBar";
import { DataManagementShell } from "@/modules/shared/Components/DataManagement/DataManagementShell";
import { DataPagination } from "@/modules/shared/Components/DataManagement/DataPagination";
import { DataTable, type DataTableColumn } from "@/modules/shared/Components/DataManagement/DataTable";
import type { QuotaTariffStatus } from "@prisma/client";
import type { TariffListQuery, TariffListResult, TariffYearConfig } from "../Models/QuotaTariff";
import { fetchTariffs } from "../Services/quotaTariffApiClient";
import { TariffYearFormModal } from "../Components/TariffYearFormModal";
import { TariffHistoryModal } from "../Components/TariffHistoryModal";
import { TariffImportModal } from "../Components/TariffImportModal";
import { TariffReconciliationModal } from "../Components/TariffReconciliationModal";
import { TariffRetireModal } from "../Components/TariffRetireModal";
import {
  formatDateTime,
  isFutureYear,
  isHistoricalYear,
  isCurrentYear,
  statusLabel,
  statusTone,
  tariffMoney,
} from "../Components/tariffUi";

type Access = {
  canCreate: boolean;
  canUpdate: boolean;
  canRetire: boolean;
  canImport: boolean;
  canReconcile: boolean;
  canExport: boolean;
  writeEnabled: boolean;
};

const FILTERS: DataFilterDefinition[] = [
  { key: "search", type: "search", label: "Buscar", placeholder: "Buscar año o categoría..." },
  {
    key: "status",
    type: "select",
    label: "Estado",
    options: [
      { value: "", label: "Todos" },
      { value: "ACTIVE", label: "Activas" },
      { value: "RETIRED", label: "Retiradas" },
      { value: "INERT", label: "Inertes" },
    ],
  },
  {
    key: "currency",
    type: "select",
    label: "Moneda",
    options: [
      { value: "", label: "Todas" },
      { value: "PEN", label: "S/ (PEN)" },
      { value: "USD", label: "US$ (USD)" },
    ],
  },
];

export function QuotasTariffsView({ access }: { access: Access }) {
  const [query, setQuery] = useState<TariffListQuery>({ page: 1, pageSize: 10 });
  const [filterValues, setFilterValues] = useState<Record<string, string>>({ search: "", status: "", currency: "" });
  const [result, setResult] = useState<TariffListResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [form, setForm] = useState<{ mode: "create" | "edit"; initial?: TariffYearConfig } | null>(null);
  const [historyYear, setHistoryYear] = useState<number | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [reconcileOpen, setReconcileOpen] = useState(false);
  const [retireYear, setRetireYear] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchTariffs(query);
      setResult(data);
      setSelectedYear((previous) => (previous != null && data.items.some((item) => item.year === previous) ? previous : data.items[0]?.year ?? null));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudieron cargar las tarifas.");
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    void load();
  }, [load]);

  const applyFilters = useCallback(() => {
    const status = filterValues.status === "ACTIVE" || filterValues.status === "RETIRED" || filterValues.status === "INERT" ? (filterValues.status as QuotaTariffStatus) : undefined;
    setQuery((previous) => ({
      ...previous,
      page: 1,
      search: filterValues.search.trim() || undefined,
      status,
      currency: filterValues.currency || undefined,
    }));
  }, [filterValues]);

  const clearFilters = useCallback(() => {
    setFilterValues({ search: "", status: "", currency: "" });
    setQuery((previous) => ({ page: 1, pageSize: previous.pageSize }));
  }, []);

  const selected = useMemo(() => result?.items.find((item) => item.year === selectedYear) ?? result?.items[0] ?? null, [result, selectedYear]);

  const actions: DataAction<TariffYearConfig>[] = [
    {
      key: "edit",
      label: "Editar",
      icon: Pencil,
      visible: (row) => access.canUpdate && access.writeEnabled && row.status !== "RETIRED",
      onClick: (row) => setForm({ mode: "edit", initial: row }),
    },
    {
      key: "history",
      label: "Historial",
      icon: History,
      onClick: (row) => setHistoryYear(row.year),
    },
    {
      key: "retire",
      label: "Retirar",
      icon: Ban,
      destructive: true,
      visible: (row) => access.canRetire && access.writeEnabled && isFutureYear(row.year) && row.status !== "RETIRED",
      onClick: (row) => setRetireYear(row.year),
    },
  ];

  const columns: DataTableColumn<TariffYearConfig>[] = [
    {
      key: "year",
      header: "Año",
      width: "16%",
      render: (row) => (
        <div className="flex items-center gap-2">
          <span className="font-semibold text-[#1a1c1c]">{row.year}</span>
          {isFutureYear(row.year) && <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-sky-700">Futura</span>}
          {isCurrentYear(row.year) && <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-emerald-700">Actual</span>}
          {isHistoricalYear(row.year) && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-slate-500">Histórica</span>}
          {row.status === "RETIRED" && <span className={`rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide ${statusTone(row.status)}`}>{statusLabel(row.status)}</span>}
        </div>
      ),
    },
    { key: "activo", header: "Activo", align: "right", render: (row) => <PriceCell amount={row.activo} currency={row.currency} /> },
    { key: "colaborador", header: "Colaborador", align: "right", render: (row) => <PriceCell amount={row.colaborador} currency={row.currency} /> },
    { key: "estudiante", header: "Estudiante", align: "right", render: (row) => <PriceCell amount={row.estudiante} currency={row.currency} /> },
    { key: "updatedAt", header: "Última modificación", width: "18%", render: (row) => <span className="text-[11px] font-medium text-slate-500">{formatDateTime(row.updatedAt)}</span> },
    { key: "actions", header: "", align: "right", width: "6%", render: (row) => <div className="flex justify-end"><DataActionMenu row={row} actions={actions} /></div> },
  ];

  return (
    <div className="space-y-5">
      <DataManagementShell
        title="Tarifas de cuotas"
        description="Administra las tarifas anuales de membresía y consulta su historial de modificaciones."
        icon={Coins}
        resultCount={result?.meta.total ?? 0}
        resultLabel="años"
        headerActions={[
          ...(access.canCreate && access.writeEnabled ? [{ key: "new", label: "Nueva tarifa", icon: Plus, onClick: () => setForm({ mode: "create" }) }] : []),
          ...(access.canImport ? [{ key: "import", label: "Importar desde SIE", icon: Upload, onClick: () => setImportOpen(true) }] : []),
          ...(access.canReconcile ? [{ key: "reconcile", label: "Conciliar", icon: ShieldCheck, onClick: () => setReconcileOpen(true) }] : []),
          ...(access.canExport ? [{ key: "export", label: "Exportar", icon: Download, onClick: () => exportCsv(result) }] : []),
        ]}
        filters={<DataFilterBar filters={FILTERS} values={filterValues} onChange={setFilterValues} onApply={applyFilters} onClear={clearFilters} loading={loading} />}
        error={error ? (
          <div role="alert" className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-rose-200 bg-white p-8 text-center shadow-sm">
            <AlertCircle size={28} className="text-rose-500" />
            <p className="text-sm font-semibold text-slate-700">{error}</p>
            <button type="button" onClick={() => void load()} className="inline-flex items-center gap-2 rounded-lg border border-[#E4E2E0] bg-white px-4 py-2 text-sm font-semibold text-[#7F561E] hover:bg-[#FDFBF8]"><RefreshCw size={14} /> Reintentar</button>
          </div>
        ) : undefined}
      >
        <div className="space-y-5">
          {!access.writeEnabled && (
            <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-900">
              Modo solo lectura: `QUOTA_TARIFFS_WRITE_ENABLED=false`. La consulta, exportación y conciliación siguen disponibles; no se puede crear, editar, retirar ni confirmar importaciones.
            </div>
          )}
          <section className="rounded-2xl border border-[#E4E2E0] bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-[#1a1c1c]">Indicadores del año</h3>
                <p className="mt-0.5 text-[11px] font-medium text-[#827568]">Importes vigentes de la configuración seleccionada.</p>
              </div>
              <AppSelect
                aria-label="Año de tarifas"
                value={selectedYear ?? ""}
                options={(result?.items ?? []).map((item) => ({ value: item.year, label: String(item.year) }))}
                onChange={(value) => setSelectedYear(Number(value))}
                searchable
                portal
                className="min-w-[120px]"
              />
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-3">
              <Indicator label="Tarifa Activo" amount={selected?.activo ?? null} currency={selected?.currency} />
              <Indicator label="Tarifa Colaborador" amount={selected?.colaborador ?? null} currency={selected?.currency} />
              <Indicator label="Tarifa Estudiante" amount={selected?.estudiante ?? null} currency={selected?.currency} />
            </div>
          </section>

          <DataTable
            data={result?.items ?? []}
            columns={columns}
            rowKey={(row) => row.year}
            loading={loading}
            emptyState={<DataEmptyState title="Sin tarifas registradas" description="Aún no hay configuraciones de tarifas. Crea la primera o importa el histórico desde ABTSO10." action={access.canCreate && access.writeEnabled ? <button type="button" onClick={() => setForm({ mode: "create" })} className="inline-flex h-9 items-center gap-2 rounded-lg bg-[#7F561E] px-4 text-xs font-semibold text-white hover:bg-[#5F3E11]"><Plus size={14} /> Nueva tarifa</button> : undefined} />}
            rowClassName={(row) => (isHistoricalYear(row.year) ? "bg-slate-50/40" : row.status === "RETIRED" ? "opacity-70" : "")}
            minWidth="960px"
            compact
          />

          {result && result.meta.total > 0 && (
            <DataPagination
              page={result.meta.page}
              pageSize={result.meta.pageSize}
              total={result.meta.total}
              totalPages={result.meta.totalPages}
              onPageChange={(page) => setQuery((previous) => ({ ...previous, page }))}
              onPageSizeChange={(pageSize) => setQuery((previous) => ({ ...previous, page: 1, pageSize }))}
              pageSizeOptions={[10, 20, 50]}
            />
          )}
        </div>
      </DataManagementShell>

      {form && (
        <TariffYearFormModal
          mode={form.mode}
          initial={form.initial}
          canWrite={access.writeEnabled && (form.mode === "create" ? access.canCreate : access.canUpdate)}
          onClose={() => setForm(null)}
          onSaved={(config) => { setSelectedYear(config.year); void load(); }}
        />
      )}
      {historyYear != null && <TariffHistoryModal year={historyYear} onClose={() => setHistoryYear(null)} />}
      {importOpen && <TariffImportModal canWrite={access.writeEnabled && access.canImport} onClose={() => setImportOpen(false)} onImported={() => void load()} />}
      {reconcileOpen && <TariffReconciliationModal onClose={() => setReconcileOpen(false)} />}
      {retireYear != null && <TariffRetireModal year={retireYear} onClose={() => setRetireYear(null)} onRetired={(config) => { setSelectedYear(config.year); void load(); }} />}
    </div>
  );
}

function PriceCell({ amount, currency }: { amount: string | null; currency: string | null | undefined }) {
  if (amount == null || amount === "") return <span className="text-[11px] font-medium text-slate-400">Sin tarifa</span>;
  const zero = Number(amount) === 0;
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`font-semibold tabular-nums ${zero ? "text-slate-500" : "text-[#1a1c1c]"}`}>{tariffMoney(amount, currency)}</span>
      {zero && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[9px] font-bold text-slate-500">0</span>}
    </span>
  );
}

function Indicator({ label, amount, currency }: { label: string; amount: string | null; currency: string | null | undefined }) {
  return (
    <div className="rounded-xl border border-[#E4E2E0] bg-[#FDFBF8] px-3 py-2.5">
      <p className="text-[10px] font-bold uppercase tracking-wide text-[#827568]">{label}</p>
      <div className="mt-1 text-base"><PriceCell amount={amount} currency={currency} /></div>
    </div>
  );
}

function exportCsv(result: TariffListResult | null) {
  if (!result || result.items.length === 0) return;
  const header = ["Año", "Activo", "Colaborador", "Estudiante", "Moneda", "Estado", "Última modificación"];
  const lines = result.items.map((item) => [item.year, item.activo ?? "", item.colaborador ?? "", item.estudiante ?? "", item.currency, item.status, item.updatedAt ?? ""]);
  const csv = [header, ...lines].map((row) => row.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(",")).join("\r\n");
  const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `tarifas-cuotas-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
