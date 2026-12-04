"use client";

import { useEffect, useState } from "react";
import { Link2 } from "lucide-react";
import { toast } from "sonner";
import { formatPeruDate } from "@/modules/shared/Utils/formatPeruDateTime";
import {
  getInstitutionalPersonLink,
  type InstitutionalPersonLinkView,
} from "../Services/institutionalPersonLinkApi";
import { InstitutionalPersonLinkDialog } from "./InstitutionalPersonLinkDialog";

export type InstitutionalIdentitySectionProps = {
  personId: number;
  internalCode: string | null;
  institutionalCode: string | null;
  documentType: string;
  documentNumber: string;
  canRead: boolean;
  canWrite: boolean;
  enabled: boolean;
};

type SectionState =
  | { kind: "loading" }
  | { kind: "loaded"; data: InstitutionalPersonLinkView }
  | { kind: "error"; message: string };

const STATUS_LABELS: Record<InstitutionalPersonLinkView["status"], string> = {
  LINKED: "Vinculado",
  PENDING: "Pendiente de vinculación",
  REVIEW_REQUIRED: "Requiere revisión",
};

const STATUS_CLASSES: Record<InstitutionalPersonLinkView["status"], string> = {
  LINKED: "border-emerald-200 bg-emerald-50 text-emerald-700",
  PENDING: "border-sky-200 bg-sky-50 text-sky-700",
  REVIEW_REQUIRED: "border-amber-200 bg-amber-50 text-amber-800",
};

const REVIEW_REASON_LABELS: Record<string, string> = {
  MULTIPLE_SIE_RECORDS: "Existen múltiples registros históricos SIE para esta persona.",
  SIE_RECORD_CONFLICT: "Existe al menos un registro SIE marcado como conflicto.",
};

export function InstitutionalIdentitySection({
  personId,
  internalCode,
  institutionalCode,
  documentType,
  documentNumber,
  canRead,
  canWrite,
  enabled,
}: InstitutionalIdentitySectionProps) {
  const [state, setState] = useState<SectionState>({ kind: "loading" });
  const [refreshKey, setRefreshKey] = useState(0);
  const [dialogOpen, setDialogOpen] = useState(false);

  useEffect(() => {
    if (!canRead || !enabled || !Number.isInteger(personId) || personId <= 0) return;
    const controller = new AbortController();
    setState({ kind: "loading" });
    void getInstitutionalPersonLink(personId, { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.kind === "ERROR") {
          setState({ kind: "error", message: result.message });
          return;
        }
        setState({ kind: "loaded", data: result.data });
      })
      .catch((error) => {
        if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) return;
        setState({ kind: "error", message: "No fue posible consultar la vinculación institucional." });
      });
    return () => controller.abort();
  }, [personId, canRead, enabled, refreshKey]);

  if (!canRead || !enabled || !Number.isInteger(personId) || personId <= 0) return null;

  const data = state.kind === "loaded" ? state.data : null;

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div>
        <h3 className="text-sm font-black text-slate-800">Identidad institucional</h3>
        <p className="mt-1 text-[11px] font-medium text-slate-500">
          Correlación entre la persona local y su identidad en SIE.
        </p>
      </div>

      {state.kind === "loading" && (
        <div role="status" className="mt-4 space-y-2">
          <div className="h-4 w-2/3 animate-pulse rounded bg-slate-100" />
          <div className="h-4 w-1/2 animate-pulse rounded bg-slate-100" />
        </div>
      )}

      {state.kind === "error" && (
        <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
          {state.message}
        </p>
      )}

      {data && (
        <InstitutionalIdentityCard
          data={data}
          internalCode={internalCode}
          institutionalCode={institutionalCode}
          canLink={Boolean(canWrite && !data.link && !data.reviewRequired)}
          onLink={() => setDialogOpen(true)}
        />
      )}

      <InstitutionalPersonLinkDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        personId={personId}
        documentType={documentType}
        documentNumber={documentNumber}
        onLinked={(statusResult) => {
          setDialogOpen(false);
          setRefreshKey((key) => key + 1);
          toast.success(statusResult === "ALREADY_LINKED" ? "La persona ya estaba vinculada." : "Identidad institucional vinculada.");
        }}
      />
    </section>
  );
}

export function InstitutionalIdentityCard({
  data,
  institutionalCode,
  canLink,
  onLink,
}: {
  data: InstitutionalPersonLinkView;
  internalCode?: string | null;
  institutionalCode: string | null;
  canLink: boolean;
  onLink: () => void;
}) {
  const showLinkAction = canLink && !data.link && !data.reviewRequired;
  const associateCode = data.institutionalCode ?? institutionalCode;
  const personCodeLabel = data.link?.epeCod
    ?? (data.status === "REVIEW_REQUIRED" ? "Requiere revisión" : associateCode ? "No requerido" : "Pendiente de vinculación");
  const linkStatusLabel = data.status === "PENDING" && associateCode ? "No requerido" : STATUS_LABELS[data.status];
  const linkStatusClass = data.status === "PENDING" && associateCode
    ? "border-slate-200 bg-slate-50 text-slate-600"
    : STATUS_CLASSES[data.status];

  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-slate-500">Estado de vinculación</span>
        <span className={`inline-flex items-center rounded-full border px-3 py-1 text-[11px] font-bold ${linkStatusClass}`}>
          {linkStatusLabel}
        </span>
      </div>

      <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
        <DataPoint label="Código de persona SIE" value={personCodeLabel} mono={Boolean(data.link)} />
        <DataPoint label="Código de asociado" value={associateCode ?? "Sin código"} mono={Boolean(associateCode)} />
        <DataPoint
          label="Última verificación"
          value={data.link?.lastVerifiedAt ? formatPeruDate(data.link.lastVerifiedAt) : "No verificada"}
        />
      </dl>

      {data.reviewRequired && (
        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-5 text-amber-900">
          <p className="font-bold">Revisión pendiente antes de vincular</p>
          <ul className="mt-1 space-y-0.5">
            {data.reasons.map((reason) => <li key={reason}>{REVIEW_REASON_LABELS[reason] ?? reason}</li>)}
          </ul>
        </div>
      )}

      {showLinkAction && (
        <div className="mt-3 flex justify-end">
          <button
            type="button"
            onClick={onLink}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E6C982] bg-[#FFF8E8] px-3 text-xs font-bold text-[#936B2E] transition hover:bg-[#F7ECD7]"
          >
            <Link2 size={14} aria-hidden="true" />
            Vincular con SIE
          </button>
        </div>
      )}
    </div>
  );
}

function DataPoint({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-semibold text-slate-500">{label}</dt>
      <dd className={`mt-0.5 break-words text-sm font-semibold text-slate-800 ${mono ? "font-mono" : ""}`}>{value}</dd>
    </div>
  );
}
