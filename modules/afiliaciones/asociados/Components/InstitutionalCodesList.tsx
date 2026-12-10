"use client";

import { CheckCircle2, History } from "lucide-react";

type InstitutionalCodeEntry = {
  externalCode: string;
  sourceType?: string | null;
  sourceDescription?: string | null;
  vigente?: boolean | null;
  category?: { code?: string | null; name?: string | null } | null;
};

const VIGENTE_CODES = new Set(["A", "E", "T", "V", "H"]);

function isVigente(entry: InstitutionalCodeEntry): boolean {
  if (typeof entry.vigente === "boolean") return entry.vigente;
  const code = entry.category?.code ?? entry.sourceType ?? "";
  return VIGENTE_CODES.has(code);
}

/**
 * Lista todos los códigos institucionales de la persona, diferenciando el
 * vigente de los históricos (reincorporaciones).
 */
export function InstitutionalCodesList({ records }: { records: InstitutionalCodeEntry[] }) {
  if (!records || records.length === 0) return null;

  const sorted = [...records].sort((left, right) => {
    const leftVigente = isVigente(left) ? 1 : 0;
    const rightVigente = isVigente(right) ? 1 : 0;
    if (leftVigente !== rightVigente) return rightVigente - leftVigente;
    return left.externalCode.localeCompare(right.externalCode);
  });

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h3 className="text-sm font-black text-slate-800">Códigos institucionales</h3>
      <p className="mt-1 text-[11px] font-medium text-slate-500">
        Todos los códigos de la persona, vigentes e históricos.
      </p>
      <ul className="mt-3 space-y-2">
        {sorted.map((entry) => {
          const vigente = isVigente(entry);
          return (
            <li
              key={entry.externalCode}
              className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-2"
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="font-mono text-sm font-bold text-slate-800">{entry.externalCode}</span>
                <span className="truncate text-xs text-slate-500">
                  {entry.sourceDescription ?? entry.category?.name ?? ""}
                </span>
              </div>
              {vigente ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                  <CheckCircle2 size={12} aria-hidden="true" /> Vigente
                </span>
              ) : (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-500">
                  <History size={12} aria-hidden="true" /> Histórico
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
