"use client";

import type { DirectoryInstitutionalMetrics } from "../Services/asociadosMetrics";

function formatNumber(value: number): string {
  return new Intl.NumberFormat("es-PE").format(value);
}

/**
 * Indicadores institucionales en línea compacta: personas únicas vs códigos.
 * Calculados dinámicamente (no constantes). Sin dashboard ni iconos.
 */
export function AsociadosMetricsBar({
  metrics,
  onOpenUnlinked,
}: {
  metrics: DirectoryInstitutionalMetrics;
  onOpenUnlinked?: () => void;
}) {
  const unlinked = metrics.codigosPendientesVinculacion;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
      <span className="font-bold text-[#172a45]">
        {formatNumber(metrics.personasAsociadas)} <span className="font-medium text-slate-500">personas únicas</span>
      </span>
      <span aria-hidden="true" className="text-slate-300">·</span>
      <span className="font-bold text-[#172a45]">
        {formatNumber(metrics.codigosInstitucionales)} <span className="font-medium text-slate-500">códigos institucionales</span>
      </span>
      <span aria-hidden="true" className="text-slate-300">·</span>
      <span className="font-bold text-[#172a45]">
        {formatNumber(metrics.personasConMultiplesCodigos)} <span className="font-medium text-slate-500">con múltiples códigos</span>
      </span>
      <span aria-hidden="true" className="text-slate-300">·</span>
      {unlinked > 0 && onOpenUnlinked ? (
        <button
          type="button"
          onClick={onOpenUnlinked}
          className="font-bold text-[#172a45] underline decoration-dotted underline-offset-2 transition-colors hover:text-[#C5A059]"
        >
          {formatNumber(unlinked)} <span className="font-medium text-slate-500">sin vinculación</span>
        </button>
      ) : (
        <span className="font-bold text-[#172a45]">
          {formatNumber(unlinked)} <span className="font-medium text-slate-500">sin vinculación</span>
        </span>
      )}
    </div>
  );
}
