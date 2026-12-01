"use client";

import type { ReactNode } from "react";
import type {
  InstitutionalPersonLookupBusinessResult,
  LookupDocumentType,
} from "../Services/institutionalPersonLookupApi";
import {
  blockerLabel,
  buildPersonName,
  classificationGuidance,
  classificationLabel,
  classificationTone,
  dateText,
  documentTypeLabel,
  situationStatusText,
} from "../Services/institutionalPersonLookupPresentation";

export type InstitutionalPersonLookupResultProps = {
  result: InstitutionalPersonLookupBusinessResult;
  document: { tipoDocumento: LookupDocumentType; numeroDocumento: string };
};

export function InstitutionalPersonLookupResult({
  result,
  document,
}: InstitutionalPersonLookupResultProps) {
  if (result.kind === "NOT_FOUND") {
    return (
      <section aria-live="polite" className="rounded-xl border border-slate-200 bg-slate-50 p-4">
        <h3 className="text-sm font-bold text-slate-800">Persona no encontrada en SIE</h3>
        <p className="mt-2 text-sm leading-6 text-slate-600">{result.message}</p>
        <p className="mt-2 text-[11px] leading-5 text-slate-500">
          Esto no confirma que la persona no exista en Afiliaciones. No se habilita ningún registro automático.
        </p>
      </section>
    );
  }

  if (result.kind === "AMBIGUOUS") {
    return (
      <section aria-live="polite" className="rounded-xl border border-amber-200 bg-amber-50 p-4">
        <h3 className="text-sm font-bold text-amber-900">Se encontraron varias coincidencias</h3>
        <p className="mt-2 text-sm leading-6 text-amber-900">{result.message}</p>
        <p className="mt-2 text-[11px] font-semibold text-amber-800">
          Coincidencias detectadas: {result.coincidencias}. Se requiere revisión manual; no se selecciona ninguna persona.
        </p>
      </section>
    );
  }

  const { person, situation } = result;
  const tone = classificationTone(situation.clasificacionIngreso);
  const conditions = new Set(situation.bloqueos);
  if (person.dadoDeBaja) conditions.add("PERSONA_DADA_DE_BAJA");
  if (person.fallecido) conditions.add("PERSONA_FALLECIDA");
  const conditionList = Array.from(conditions);
  const isNew = situation.clasificacionIngreso === "NUEVO";
  const isReentry = situation.clasificacionIngreso === "REINGRESO";
  const hasStatus = Boolean(situation.estadoDescripcion || situation.estado);

  return (
    <section aria-live="polite" className="space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="break-words text-lg font-black tracking-tight text-slate-800">
            {buildPersonName(person)}
          </h3>
          <p className="mt-1 text-xs font-medium text-slate-500">
            {documentTypeLabel(document.tipoDocumento)} {document.numeroDocumento}
          </p>
        </div>
        <span className={`inline-flex w-fit shrink-0 items-center rounded-full border px-3 py-1 text-[11px] font-bold ${tone.badgeClass}`}>
          {classificationLabel(situation.clasificacionIngreso)}
        </span>
      </header>

      <div className={`rounded-xl border px-4 py-3 text-sm leading-6 ${tone.calloutClass}`}>
        {classificationGuidance(situation.clasificacionIngreso)}
      </div>

      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
        <DataPoint label="Código de persona" value={person.codigo} mono />
        <DataPoint
          label={isNew ? "Código de asociado" : isReentry ? "Código anterior de asociado" : "Código de asociado"}
          value={isNew ? "No asignado" : situation.codigoAsociado ?? "No asignado"}
          mono={!isNew}
        />
        {!isNew && hasStatus && (
          <DataPoint
            label={isReentry ? "Estado anterior" : "Estado institucional"}
            value={situationStatusText(situation)}
          />
        )}
        {situation.fechaIncorporacion && (
          <DataPoint label="Fecha de incorporación" value={dateText(situation.fechaIncorporacion)} />
        )}
        {situation.finMembresia && (
          <DataPoint label="Fin de membresía" value={dateText(situation.finMembresia)} />
        )}
        {situation.cantidadRegistrosHistoricos > 0 && (
          <DataPoint label="Registros históricos" value={String(situation.cantidadRegistrosHistoricos)} />
        )}
        {conditionList.length > 0 && (
          <DataPoint
            label="Condiciones"
            value={
              <ul className="space-y-1">
                {conditionList.map((condition) => (
                  <li key={condition}>{blockerLabel(condition)}</li>
                ))}
              </ul>
            }
          />
        )}
      </dl>

      <div className="space-y-1 border-t border-slate-100 pt-3 text-[11px] leading-5 text-slate-500">
        <p>
          El código de persona pertenece a SIE. El código de asociado identifica una incorporación institucional. Ninguno es el código interno de Afiliaciones.
        </p>
        {situation.finMembresia && (
          <p>El fin de membresía registrado en SIE no confirma pagos ni la elegibilidad del carnet virtual.</p>
        )}
      </div>
    </section>
  );
}

function DataPoint({ label, value, mono = false }: { label: string; value: ReactNode; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-semibold text-slate-500">{label}</dt>
      <dd className={`mt-0.5 break-words text-sm font-semibold text-slate-800 ${mono ? "font-mono" : ""}`}>{value}</dd>
    </div>
  );
}
