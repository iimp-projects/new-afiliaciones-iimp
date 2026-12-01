"use client";

import { Search } from "lucide-react";

export type InstitutionalPersonLookupTriggerProps = {
  canLookup: boolean;
  enabled: boolean;
  onOpen: () => void;
};

/**
 * Punto de entrada del buscador institucional. La visibilidad es solo UX:
 * la ruta interna vuelve a validar permisos y feature flag en el servidor.
 */
export function InstitutionalPersonLookupTrigger({
  canLookup,
  enabled,
  onOpen,
}: InstitutionalPersonLookupTriggerProps) {
  if (!canLookup || !enabled) return null;

  return (
    <button
      type="button"
      onClick={onOpen}
      title="Consultar una persona en el maestro institucional de SIE"
      aria-label="Consultar persona en el maestro institucional de SIE"
      className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-[#E6C982] bg-[#FFF8E8] px-4 text-xs font-bold text-[#936B2E] shadow-sm transition hover:bg-[#F7ECD7] hover:text-[#7F561E]"
    >
      <Search size={14} strokeWidth={2.5} aria-hidden="true" />
      Consultar persona
    </button>
  );
}
