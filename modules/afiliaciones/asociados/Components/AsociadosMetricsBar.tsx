"use client";

import { Building2, Hash, Layers, UserRoundCheck } from "lucide-react";
import type { DirectoryInstitutionalMetrics } from "../Services/asociadosMetrics";

function formatNumber(value: number): string {
  return new Intl.NumberFormat("es-PE").format(value);
}

/**
 * Indicadores compactos del padrón institucional (personas únicas vs códigos).
 * Se muestran de forma independiente de los resultados de filtros/búsquedas.
 */
export function AsociadosMetricsBar({
  metrics,
  onOpenUnlinked,
}: {
  metrics: DirectoryInstitutionalMetrics;
  onOpenUnlinked?: () => void;
}) {
  const items = [
    { label: "Personas asociadas", value: metrics.personasAsociadas, icon: UserRoundCheck },
    { label: "Códigos institucionales", value: metrics.codigosInstitucionales, icon: Hash },
    { label: "Personas con múltiples códigos", value: metrics.personasConMultiplesCodigos, icon: Layers },
    { label: "Códigos sin vinculación", value: metrics.codigosPendientesVinculacion, icon: Building2 },
  ];

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {items.map((item) => {
        const Icon = item.icon;
        const isUnlinked = item.label === "Códigos sin vinculación";
        const clickable = isUnlinked && item.value > 0 && onOpenUnlinked;
        const content = (
          <>
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#172a45]/5 text-[#172a45]">
              <Icon size={18} strokeWidth={2} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-2xl font-black leading-none tracking-tight text-[#172a45]">
                {formatNumber(item.value)}
              </p>
              <p className="mt-1 truncate text-[11px] font-bold leading-tight text-slate-500">{item.label}</p>
            </div>
          </>
        );
        if (clickable) {
          return (
            <button
              key={item.label}
              type="button"
              onClick={onOpenUnlinked}
              className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-amber-200 hover:bg-amber-50/40"
            >
              {content}
            </button>
          );
        }
        return (
          <div key={item.label} className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            {content}
          </div>
        );
      })}
    </div>
  );
}
