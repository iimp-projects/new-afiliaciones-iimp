"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { fetchUnlinkedInstitutionalCodesAction, type UnlinkedInstitutionalCode } from "../Actions/asociados.actions";

type DialogState =
  | { kind: "loading" }
  | { kind: "loaded"; codes: UnlinkedInstitutionalCode[] }
  | { kind: "error"; message: string };

/**
 * Diálogo de consulta de códigos institucionales sin vinculación.
 * Solo lectura: no permite asignar identidades.
 */
export function UnlinkedCodesDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [state, setState] = useState<DialogState>({ kind: "loading" });

  useEffect(() => {
    if (!open) return;
    let active = true;
    setState({ kind: "loading" });
    void fetchUnlinkedInstitutionalCodesAction()
      .then((codes) => { if (active) setState({ kind: "loaded", codes }); })
      .catch(() => { if (active) setState({ kind: "error", message: "No fue posible consultar los códigos sin vinculación." }); });
    return () => { active = false; };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[999999] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm animate-in fade-in duration-200"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl animate-in zoom-in-95 duration-200">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="text-base font-black text-slate-900">Códigos sin vinculación</h2>
            <p className="mt-0.5 text-xs font-medium text-slate-500">
              Excepciones institucionales pendientes de revisión. No se asignan identidades aquí.
            </p>
          </div>
          <button onClick={onClose} className="rounded-full p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700" aria-label="Cerrar">
            <X size={18} />
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto px-5 py-4">
          {state.kind === "loading" && <p className="py-6 text-center text-sm text-slate-400">Cargando…</p>}
          {state.kind === "error" && (
            <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">{state.message}</p>
          )}
          {state.kind === "loaded" && (
            state.codes.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">No hay códigos sin vinculación.</p>
            ) : (
              <ul className="space-y-2">
                {state.codes.map((code) => (
                  <li key={code.externalCode} className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-bold text-slate-800">{code.externalCode}</span>
                      <span className="text-xs text-slate-500">{code.sourceDescription ?? code.sourceType}</span>
                    </div>
                    <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-700">
                      Tipo {code.sourceDocumentType ?? "?"}
                    </span>
                  </li>
                ))}
              </ul>
            )
          )}
        </div>
      </div>
    </div>
  );
}
