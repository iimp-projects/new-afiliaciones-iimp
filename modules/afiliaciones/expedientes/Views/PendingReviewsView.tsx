"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { History, Loader2, Mail, RefreshCw, Send } from "lucide-react";
import { DataEmptyState } from "@/modules/shared/Components/DataManagement/DataEmptyState";
import { DataFilterBar, type DataFilterDefinition } from "@/modules/shared/Components/DataManagement/DataFilterBar";
import { DataManagementShell, type DataManagementHeaderAction } from "@/modules/shared/Components/DataManagement/DataManagementShell";
import { DataPagination } from "@/modules/shared/Components/DataManagement/DataPagination";
import { DataTable, type DataTableColumn } from "@/modules/shared/Components/DataManagement/DataTable";
import type {
  PendingReviewHistoryItem,
  PendingReviewItem,
  PendingReviewListResult,
} from "@/modules/afiliaciones/expedientes/Services/PendingReviewNotificationService";
import {
  PENDING_REVIEW_AREA_LABELS,
  PENDING_REVIEW_AREAS,
  PENDING_REVIEW_RECIPIENTS,
  defaultRecipientsForAreas,
  type PendingReviewArea,
} from "@/modules/afiliaciones/expedientes/Utils/pendingReviewRecipients";

type ListResponse = PendingReviewListResult & { success: boolean; error?: string };
type HistoryResponse = { success: boolean; data?: PendingReviewHistoryItem[]; meta?: { page: number; pageSize: number; total: number; totalPages: number }; error?: string };
type SendResponse = { success: boolean; message?: string; error?: string };
type BulkResponse = {
  success: boolean;
  data?: { total: number; sent: number; failed: Array<{ applicationId: number; area: string; error: string }> };
  error?: string;
};
type PendingFilters = Record<string, string>;
type HistoryFilters = Record<string, string>;
type ActiveTab = "pending" | "history";

const EMPTY_FILTERS: PendingFilters = {
  search: "",
  area: "",
  status: "",
  modality: "",
  validationStatus: "",
  logisticValidation: "",
  associateValidation: "",
  comiteValidation: "",
  legalValidation: "",
  comunicacionesValidation: "",
  endorsementStatus: "",
  paymentStatus: "",
  dateFrom: "",
  dateTo: "",
  orderBy: "",
};
const EMPTY_HISTORY_FILTERS: HistoryFilters = { search: "", area: "", dateFrom: "", dateTo: "" };

const AREA_OPTIONS = [
  { value: "LOGISTICA", label: "Logística" },
  { value: "ASOCIADOS", label: "Atención al Asociado" },
  { value: "COMITE", label: "Comité" },
];
const APPLICATION_STATUS_OPTIONS = [
  { value: "PENDING", label: "Pendiente" },
  { value: "UNDER_EVALUACION", label: "En Evaluación" },
  { value: "OBSERVED", label: "Observado" },
  { value: "RESOLVED", label: "Subsanado" },
  { value: "READY_FOR_PAYMENT", label: "Apto para Pago" },
  { value: "COMPLETED", label: "Completado" },
  { value: "REJECTED", label: "Rechazado" },
];
const MODALITY_OPTIONS = [
  { value: "ACTIVE", label: "Asociado Activo" },
  { value: "STUDENT", label: "Asociado Estudiante" },
];
const VALIDATION_STATUS_OPTIONS = [
  { value: "PENDING", label: "Pendiente" },
  { value: "UNDER_EVALUATION", label: "En evaluación" },
];
const AREA_VALIDATION_OPTIONS = [
  { value: "PENDING", label: "Pendiente" },
  { value: "UNDER_EVALUATION", label: "En evaluación" },
  { value: "OBSERVED", label: "Observado" },
  { value: "RESOLVED", label: "Subsanado" },
  { value: "APPROVED", label: "Aprobado" },
  { value: "REJECTED", label: "Rechazado" },
];
const ENDORSEMENT_OPTIONS = [
  { value: "PENDING", label: "Pendiente" },
  { value: "APPROVED", label: "Aprobado" },
  { value: "REJECTED", label: "Rechazado" },
];
const PAYMENT_STATUS_OPTIONS = [
  { value: "PENDING", label: "Pendiente" },
  { value: "PAID", label: "Pagado" },
  { value: "FAILED", label: "Fallido" },
];
const ORDER_OPTIONS = [
  { value: "recent", label: "Más recientes" },
  { value: "oldest", label: "Más antiguos" },
];
const APPLICATION_STATUS_LABELS: Readonly<Record<string, string>> = {
  DRAFT: "Borrador",
  PENDING: "Pendiente",
  UNDER_EVALUACION: "En evaluación",
  OBSERVED: "Observado",
  RESOLVED: "Subsanado",
  READY_FOR_PAYMENT: "Apto para pago",
  COMPLETED: "Completado",
  REJECTED: "Rechazado",
};
const VALIDATION_STATUS_LABELS: Readonly<Record<string, string>> = {
  PENDING: "Pendiente",
  UNDER_EVALUATION: "En evaluación",
};
const MODE_LABELS: Readonly<Record<string, string>> = {
  SINGLE: "Individual",
  BULK_SELECTED: "Masivo (seleccionados)",
  BULK_FILTERED: "Masivo (todos filtrados)",
};
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const AREA_BADGE_CLASSES: Readonly<Record<PendingReviewArea, string>> = {
  LOGISTICA: "border-sky-200 bg-sky-50 text-sky-700",
  ASOCIADOS: "border-amber-200 bg-amber-50 text-amber-800",
  COMITE: "border-violet-200 bg-violet-50 text-violet-700",
};
const AREA_TEXT_CLASSES: Readonly<Record<PendingReviewArea, string>> = {
  LOGISTICA: "text-sky-600",
  ASOCIADOS: "text-amber-600",
  COMITE: "text-violet-600",
};

function areaBadgeClass(area: string | null | undefined): string {
  return (area && AREA_BADGE_CLASSES[area as PendingReviewArea]) || "border-slate-200 bg-slate-50 text-slate-700";
}

function areaTextClass(area: PendingReviewArea): string {
  return AREA_TEXT_CLASSES[area] ?? "text-slate-500";
}

type ConfirmState =
  | { kind: "single"; item: PendingReviewItem }
  | { kind: "selected"; items: PendingReviewItem[] }
  | { kind: "filtered"; count: number };

type RecordHistoryTarget = {
  applicationId: number;
  applicantName: string;
  applicationCode: string;
};

function defaultRecipientsForConfirm(state: ConfirmState, areaFilter: string): string[] {
  if (state.kind === "single") return defaultRecipientsForAreas([state.item.area]);
  if (state.kind === "selected") {
    return defaultRecipientsForAreas([...new Set(state.items.map((item) => item.area))]);
  }
  if (areaFilter && (PENDING_REVIEW_AREAS as string[]).includes(areaFilter)) {
    return defaultRecipientsForAreas([areaFilter as PendingReviewArea]);
  }
  return defaultRecipientsForAreas(PENDING_REVIEW_AREAS);
}

function formatDateTime(value: string, withSeconds = false): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("es-PE", {
    dateStyle: "medium",
    timeStyle: withSeconds ? "medium" : "short",
  }).format(date);
}

function itemKey(item: { applicationId: number; area: string }): string {
  return `${item.applicationId}:${item.area}`;
}

export function PendingReviewsView() {
  const [mounted, setMounted] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>("pending");
  const [filters, setFilters] = useState<PendingFilters>(EMPTY_FILTERS);
  const [items, setItems] = useState<PendingReviewItem[]>([]);
  const [meta, setMeta] = useState({ page: 1, pageSize: 10, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [sendingKey, setSendingKey] = useState<string | null>(null);
  const [bulkSending, setBulkSending] = useState<"selected" | "filtered" | null>(null);
  const [sentKeys, setSentKeys] = useState<Set<string>>(new Set());
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [recordHistoryTarget, setRecordHistoryTarget] = useState<RecordHistoryTarget | null>(null);
  const [recordHistoryItems, setRecordHistoryItems] = useState<PendingReviewHistoryItem[]>([]);
  const [recordHistoryTotal, setRecordHistoryTotal] = useState(0);
  const [recordHistoryLoading, setRecordHistoryLoading] = useState(false);
  const [recordHistoryError, setRecordHistoryError] = useState("");
  const [selectedRecipients, setSelectedRecipients] = useState<string[]>([]);
  const [customRecipients, setCustomRecipients] = useState<string[]>([]);
  const [customRecipientInput, setCustomRecipientInput] = useState("");
  const [recipientError, setRecipientError] = useState("");

  const [historyFilters, setHistoryFilters] = useState<HistoryFilters>(EMPTY_HISTORY_FILTERS);
  const [historyItems, setHistoryItems] = useState<PendingReviewHistoryItem[]>([]);
  const [historyMeta, setHistoryMeta] = useState({ page: 1, pageSize: 10, total: 0, totalPages: 1 });
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");

  const load = useCallback(async (signal: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({
        page: String(meta.page),
        pageSize: "10",
        orderBy: filters.orderBy || "recent",
      });
      for (const key of [
        "search",
        "area",
        "status",
        "modality",
        "validationStatus",
        "logisticValidation",
        "associateValidation",
        "comiteValidation",
        "legalValidation",
        "comunicacionesValidation",
        "endorsementStatus",
        "paymentStatus",
        "dateFrom",
        "dateTo",
      ] as const) {
        if (filters[key]) params.set(key, filters[key]);
      }
      const response = await fetch(`/api/afiliaciones/administracion/revisiones-pendientes?${params.toString()}`, { signal, cache: "no-store" });
      const body = (await response.json()) as ListResponse;
      if (!response.ok || !body.success) throw new Error(body.error || "No se pudieron cargar las revisiones pendientes.");
      setItems(body.data ?? []);
      setMeta((current) => ({
        ...current,
        ...(body.meta ?? {}),
        page: body.meta?.page ?? current.page,
        pageSize: body.meta?.pageSize ?? 10,
        total: body.meta?.total ?? 0,
        totalPages: body.meta?.totalPages ?? 1,
      }));
    } catch (cause) {
      if ((cause as Error)?.name !== "AbortError") setError(cause instanceof Error ? cause.message : "No se pudieron cargar las revisiones pendientes.");
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [filters, meta.page]);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => { void load(controller.signal); }, 300);
    return () => {
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [load]);

  const loadHistory = useCallback(async (signal: AbortSignal) => {
    setHistoryLoading(true);
    setHistoryError("");
    try {
      const params = new URLSearchParams({ page: String(historyMeta.page) });
      for (const key of ["search", "area", "dateFrom", "dateTo"] as const) {
        if (historyFilters[key]) params.set(key, historyFilters[key]);
      }
      const response = await fetch(`/api/afiliaciones/administracion/revisiones-pendientes/historial?${params.toString()}`, { signal, cache: "no-store" });
      const body = (await response.json()) as HistoryResponse;
      if (!response.ok || !body.success) throw new Error(body.error || "No se pudo cargar el historial de envíos.");
      setHistoryItems(body.data ?? []);
      setHistoryMeta((current) => ({
        ...current,
        ...(body.meta ?? {}),
        page: body.meta?.page ?? current.page,
        pageSize: body.meta?.pageSize ?? 10,
        total: body.meta?.total ?? 0,
        totalPages: body.meta?.totalPages ?? 1,
      }));
    } catch (cause) {
      if ((cause as Error)?.name !== "AbortError") setHistoryError(cause instanceof Error ? cause.message : "No se pudo cargar el historial de envíos.");
    } finally {
      if (!signal.aborted) setHistoryLoading(false);
    }
  }, [historyFilters, historyMeta.page]);

  useEffect(() => {
    if (activeTab !== "history") return;
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => { void loadHistory(controller.signal); }, 300);
    return () => {
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [activeTab, loadHistory]);

  const updateFilters = (next: PendingFilters) => {
    setFilters(next);
    setMeta((current) => ({ ...current, page: 1 }));
    setSelectedKeys(new Set());
  };
  const clearFilters = () => {
    setFilters(EMPTY_FILTERS);
    setMeta((current) => ({ ...current, page: 1 }));
    setSelectedKeys(new Set());
  };
  const updateHistoryFilters = (next: HistoryFilters) => {
    setHistoryFilters(next);
    setHistoryMeta((current) => ({ ...current, page: 1 }));
  };
  const clearHistoryFilters = () => {
    setHistoryFilters(EMPTY_HISTORY_FILTERS);
    setHistoryMeta((current) => ({ ...current, page: 1 }));
  };

  const primaryFilters: DataFilterDefinition[] = [
    { key: "search", type: "search", placeholder: "Buscar por DNI, nombre o código APP..." },
    { key: "area", type: "select", placeholder: "Todas las áreas", options: AREA_OPTIONS },
    { key: "status", type: "select", placeholder: "Todos los estados", options: APPLICATION_STATUS_OPTIONS },
    { key: "modality", type: "select", placeholder: "Todas las modalidades", options: MODALITY_OPTIONS },
  ];
  const advancedFilters: DataFilterDefinition[] = [
    { key: "validationStatus", type: "select", label: "Estado del área pendiente", placeholder: "Todos los estados", options: VALIDATION_STATUS_OPTIONS },
    { key: "associateValidation", type: "select", label: "Atención al Asociado", placeholder: "Todos los estados", options: AREA_VALIDATION_OPTIONS },
    { key: "logisticValidation", type: "select", label: "Logística", placeholder: "Todos los estados", options: AREA_VALIDATION_OPTIONS },
    { key: "comiteValidation", type: "select", label: "Comité Evaluador", placeholder: "Todos los estados", options: AREA_VALIDATION_OPTIONS },
    { key: "legalValidation", type: "select", label: "Asesoría Legal", placeholder: "Todos los estados", options: AREA_VALIDATION_OPTIONS },
    { key: "comunicacionesValidation", type: "select", label: "Comunicaciones", placeholder: "Todos los estados", options: AREA_VALIDATION_OPTIONS },
    { key: "endorsementStatus", type: "select", label: "Avales", placeholder: "Todos los estados", options: ENDORSEMENT_OPTIONS },
    { key: "paymentStatus", type: "select", label: "Estado de pago", placeholder: "Todos los estados", options: PAYMENT_STATUS_OPTIONS },
    { key: "orderBy", type: "select", label: "Ordenar por", placeholder: "Más recientes", options: ORDER_OPTIONS },
    { key: "dateFrom", type: "date", label: "Registrado desde" },
    { key: "dateTo", type: "date", label: "Registrado hasta" },
  ];

  const historyPrimaryFilters: DataFilterDefinition[] = [
    { key: "search", type: "search", placeholder: "Buscar por postulante, código o expediente..." },
    { key: "area", type: "select", placeholder: "Todas las áreas", options: AREA_OPTIONS },
  ];
  const historyAdvancedFilters: DataFilterDefinition[] = [
    { key: "dateFrom", type: "date", label: "Enviado desde" },
    { key: "dateTo", type: "date", label: "Enviado hasta" },
  ];

  const openConfirm = (state: ConfirmState) => {
    setError("");
    setMessage("");
    setRecipientError("");
    setCustomRecipients([]);
    setCustomRecipientInput("");
    setSelectedRecipients(defaultRecipientsForConfirm(state, filters.area));
    setConfirmState(state);
  };

  const toggleRecipient = (email: string) => {
    setRecipientError("");
    setSelectedRecipients((current) => current.includes(email) ? current.filter((item) => item !== email) : [...current, email]);
  };

  const addCustomRecipient = () => {
    const email = customRecipientInput.trim().toLowerCase();
    if (!email) return;
    if (!EMAIL_PATTERN.test(email)) {
      setRecipientError("Ingresa un correo electrónico válido.");
      return;
    }
    if (!selectedRecipients.includes(email) && !customRecipients.includes(email)) {
      setCustomRecipients((current) => [...current, email]);
    }
    setCustomRecipientInput("");
    setRecipientError("");
  };

  const executeSendEmail = async (item: PendingReviewItem, recipients: string[]) => {
    const key = itemKey(item);
    setSendingKey(key);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/afiliaciones/administracion/revisiones-pendientes/${item.applicationId}/notificar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ area: item.area, recipients }),
      });
      const body = (await response.json()) as SendResponse;
      if (!response.ok || !body.success) throw new Error(body.error || "No se pudo enviar el correo.");
      setMessage(`Correo enviado para ${item.applicantName} (${item.areaLabel}).`);
      setSentKeys((current) => new Set(current).add(key));
      setItems((current) => current.map((entry) => itemKey(entry) === key ? { ...entry, sendCount: entry.sendCount + 1 } : entry));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo enviar el correo.");
    } finally {
      setSendingKey(null);
    }
  };

  const reportBulkResult = (result: { total: number; sent: number; failed: Array<{ applicationId: number; area: string; error: string }> }, targets: Array<{ applicationId: number; area: string }>) => {
    const failedKeys = new Set(result.failed.map((item) => itemKey(item)));
    const succeeded = targets.filter((target) => !failedKeys.has(itemKey(target)));
    if (succeeded.length > 0) {
      const succeededKeys = new Set(succeeded.map((item) => itemKey(item)));
      setSentKeys((current) => {
        const next = new Set(current);
        for (const item of succeeded) next.add(itemKey(item));
        return next;
      });
      setItems((current) => current.map((entry) => succeededKeys.has(itemKey(entry)) ? { ...entry, sendCount: entry.sendCount + 1 } : entry));
    }
    if (result.failed.length > 0) {
      const details = result.failed.slice(0, 5).map((item) => `#${item.applicationId} (${item.area === "LOGISTICA" ? "Logística" : "Atención al Asociado"}): ${item.error}`).join(" · ");
      setMessage(`Se enviaron ${result.sent} de ${result.total} correos.`);
      setError(`No se pudieron enviar ${result.failed.length} correo(s): ${details}${result.failed.length > 5 ? "…" : ""}`);
    } else {
      setMessage(`Se enviaron ${result.sent} de ${result.total} correos correctamente.`);
    }
  };

  const openSelectedConfirm = () => {
    const selectedItems = items.filter((item) => selectedKeys.has(itemKey(item)) && !sentKeys.has(itemKey(item)));
    if (selectedItems.length === 0) {
      setError("Selecciona al menos un expediente pendiente para enviar.");
      return;
    }
    openConfirm({ kind: "selected", items: selectedItems });
  };

  const executeSendSelected = async (selectedItems: PendingReviewItem[], recipients: string[]) => {
    setBulkSending("selected");
    setError("");
    setMessage("");
    try {
      const targets = selectedItems.map((item) => ({ applicationId: item.applicationId, area: item.area }));
      const response = await fetch("/api/afiliaciones/administracion/revisiones-pendientes/notificar-masivo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "selected", items: targets, recipients }),
      });
      const body = (await response.json()) as BulkResponse;
      if (!response.ok || !body.success || !body.data) throw new Error(body.error || "No se pudo realizar el envío masivo.");
      reportBulkResult(body.data, targets);
      setSelectedKeys(new Set());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo realizar el envío masivo.");
    } finally {
      setBulkSending(null);
    }
  };

  const openFilteredConfirm = () => {
    openConfirm({ kind: "filtered", count: meta.total });
  };

  const executeSendFiltered = async (recipients: string[]) => {
    setBulkSending("filtered");
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/afiliaciones/administracion/revisiones-pendientes/notificar-masivo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "filtered", filters, recipients }),
      });
      const body = (await response.json()) as BulkResponse;
      if (!response.ok || !body.success || !body.data) throw new Error(body.error || "No se pudo realizar el envío masivo.");
      reportBulkResult(body.data, items.map((item) => ({ applicationId: item.applicationId, area: item.area })));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo realizar el envío masivo.");
    } finally {
      setBulkSending(null);
    }
  };

  const openRecordHistory = async (target: RecordHistoryTarget) => {
    setRecordHistoryTarget(target);
    setRecordHistoryItems([]);
    setRecordHistoryTotal(0);
    setRecordHistoryError("");
    setRecordHistoryLoading(true);
    try {
      const params = new URLSearchParams({ applicationId: String(target.applicationId), page: "1" });
      const response = await fetch(`/api/afiliaciones/administracion/revisiones-pendientes/historial?${params.toString()}`, { cache: "no-store" });
      const body = (await response.json()) as HistoryResponse;
      if (!response.ok || !body.success) throw new Error(body.error || "No se pudo cargar el historial del expediente.");
      setRecordHistoryItems(body.data ?? []);
      setRecordHistoryTotal(body.meta?.total ?? body.data?.length ?? 0);
    } catch (cause) {
      setRecordHistoryError(cause instanceof Error ? cause.message : "No se pudo cargar el historial del expediente.");
    } finally {
      setRecordHistoryLoading(false);
    }
  };

  const confirmSend = async () => {
    if (!confirmState) return;
    const recipients = [...selectedRecipients, ...customRecipients];
    if (recipients.length === 0) {
      setRecipientError("Selecciona al menos un destinatario o agrega uno nuevo.");
      return;
    }
    const state = confirmState;
    setConfirming(true);
    try {
      if (state.kind === "single") await executeSendEmail(state.item, recipients);
      else if (state.kind === "selected") await executeSendSelected(state.items, recipients);
      else await executeSendFiltered(recipients);
    } finally {
      setConfirming(false);
      setConfirmState(null);
    }
  };

  const selectedCount = useMemo(
    () => items.filter((item) => selectedKeys.has(itemKey(item)) && !sentKeys.has(itemKey(item))).length,
    [items, selectedKeys, sentKeys],
  );
  const allVisibleSelected = items.length > 0 && items.every((item) => selectedKeys.has(itemKey(item)));
  const toggleAllVisible = () => {
    setSelectedKeys((current) => {
      const next = new Set(current);
      if (items.every((item) => next.has(itemKey(item)))) {
        for (const item of items) next.delete(itemKey(item));
      } else {
        for (const item of items) next.add(itemKey(item));
      }
      return next;
    });
  };
  const toggleRow = (item: PendingReviewItem) => {
    const key = itemKey(item);
    setSelectedKeys((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const pendingColumns: DataTableColumn<PendingReviewItem>[] = [
    {
      key: "n",
      header: "#",
      align: "right",
      width: "52px",
      render: (row) => (
        <span className="whitespace-nowrap text-sm font-normal tabular-nums text-slate-400">
          {items.findIndex((entry) => itemKey(entry) === itemKey(row)) + 1 + (meta.page - 1) * meta.pageSize}
        </span>
      ),
    },
    {
      key: "select",
      header: <input type="checkbox" aria-label="Seleccionar todos los expedientes visibles" checked={allVisibleSelected} onChange={toggleAllVisible} className="h-4 w-4 cursor-pointer accent-[#C5A059]" />,
      width: "44px",
      align: "center",
      render: (row) => (
        <input
          type="checkbox"
          aria-label={`Seleccionar ${row.applicantName}`}
          checked={selectedKeys.has(itemKey(row))}
          onChange={() => toggleRow(row)}
          className="h-4 w-4 cursor-pointer accent-[#C5A059]"
        />
      ),
    },
    {
      key: "applicant",
      header: "Postulante",
      minWidth: "220px",
      render: (row) => (
        <div>
          <span className="block text-sm font-normal uppercase text-slate-800">{row.applicantName}</span>
          <span className="mt-0.5 block text-xs font-normal text-slate-500">{row.affiliateType === "STUDENT" ? "Asociado Estudiante" : "Asociado Activo"}</span>
        </div>
      ),
    },
    { key: "document", header: "Documento", minWidth: "130px", render: (row) => <span className="whitespace-nowrap text-sm font-normal text-slate-700">{row.documentType} {row.documentNumber}</span> },
    { key: "code", header: "Código", minWidth: "120px", render: (row) => <span className="whitespace-nowrap text-sm font-normal text-slate-700">{row.applicationCode}</span> },
    {
      key: "status",
      header: "Estado general",
      minWidth: "125px",
      render: (row) => <span className="whitespace-nowrap rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-semibold text-slate-600">{APPLICATION_STATUS_LABELS[row.applicationStatus] ?? row.applicationStatus}</span>,
    },
    {
      key: "area",
      header: "Área pendiente",
      minWidth: "145px",
      render: (row) => <span className={`inline-flex whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold ${areaBadgeClass(row.area)}`}>{row.areaLabel}</span>,
    },
    {
      key: "validationStatus",
      header: "Estado del área",
      minWidth: "115px",
      render: (row) => <span className="whitespace-nowrap text-sm font-normal text-slate-600">{VALIDATION_STATUS_LABELS[row.validationStatus] ?? row.validationStatus}</span>,
    },
    { key: "pendingSince", header: "Pendiente desde", minWidth: "150px", render: (row) => <span className="whitespace-nowrap text-sm font-normal text-slate-500">{formatDateTime(row.pendingSince)}</span> },
    {
      key: "sendCount",
      header: "Envíos",
      align: "center",
      width: "86px",
      render: (row) => (
        <span className={`whitespace-nowrap text-sm font-medium ${row.sendCount > 0 ? "text-[#7F561E]" : "text-slate-400"}`}>
          {row.sendCount === 0 ? "—" : `${row.sendCount} ${row.sendCount === 1 ? "vez" : "veces"}`}
        </span>
      ),
    },
    {
      key: "actions",
      header: "Acciones",
      align: "center",
      width: "92px",
      render: (row) => {
        const key = itemKey(row);
        const isSending = sendingKey === key;
        const wasSent = sentKeys.has(key);
        return (
          <div className="inline-flex items-center justify-center gap-1">
            <button
              type="button"
              onClick={() => openConfirm({ kind: "single", item: row })}
              disabled={isSending || wasSent || bulkSending !== null}
              title={wasSent ? "Correo ya enviado" : `Enviar correo recordatorio a ${row.areaLabel}`}
              aria-label={wasSent ? "Correo ya enviado" : "Enviar correo recordatorio"}
              className={`rounded-lg p-2 transition disabled:cursor-not-allowed disabled:opacity-40 ${wasSent ? "text-emerald-600" : "text-[#936B2E] hover:bg-[#FFF8E8]"}`}
            >
              {isSending ? <Loader2 size={17} className="animate-spin" /> : wasSent ? <Mail size={17} /> : <Send size={17} />}
            </button>
            <button
              type="button"
              onClick={() => void openRecordHistory({ applicationId: row.applicationId, applicantName: row.applicantName, applicationCode: row.applicationCode })}
              title="Ver historial de envíos del expediente"
              aria-label="Ver historial de envíos del expediente"
              className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-700"
            >
              <History size={17} />
            </button>
          </div>
        );
      },
    },
  ];

  const historyColumns: DataTableColumn<PendingReviewHistoryItem>[] = [
    {
      key: "n",
      header: "#",
      align: "right",
      width: "52px",
      render: (row) => (
        <span className="whitespace-nowrap text-sm font-normal tabular-nums text-slate-400">
          {historyItems.findIndex((entry) => entry.id === row.id) + 1 + (historyMeta.page - 1) * historyMeta.pageSize}
        </span>
      ),
    },
    { key: "sentAt", header: "Fecha y hora", minWidth: "175px", render: (row) => <span className="whitespace-nowrap text-sm font-normal text-slate-600">{formatDateTime(row.sentAt, true)}</span> },
    { key: "applicant", header: "Postulante", minWidth: "220px", render: (row) => <span className="block text-sm font-normal uppercase text-slate-800">{row.applicantName ?? "—"}</span> },
    { key: "code", header: "Código", minWidth: "125px", render: (row) => <span className="whitespace-nowrap text-sm font-normal text-slate-700">{row.applicationCode ?? "—"}</span> },
    {
      key: "area",
      header: "Área",
      minWidth: "150px",
      render: (row) => row.areaLabel ? <span className={`inline-flex whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold ${areaBadgeClass(row.area)}`}>{row.areaLabel}</span> : <span className="text-sm text-slate-400">—</span>,
    },
    { key: "sentBy", header: "Enviado por", minWidth: "150px", render: (row) => <span className="text-sm font-normal text-slate-600">{row.sentBy ?? "—"}</span> },
    { key: "mode", header: "Tipo de envío", minWidth: "150px", render: (row) => <span className="whitespace-nowrap text-sm font-normal text-slate-600">{row.mode ? MODE_LABELS[row.mode] ?? row.mode : "—"}</span> },
    {
      key: "recipients",
      header: "Destinatarios",
      minWidth: "130px",
      render: (row) => <span className="block max-w-[260px] whitespace-normal break-words text-xs font-normal text-slate-500" title={row.recipients.join(", ")}>{row.recipients.length > 0 ? row.recipients.join(", ") : "—"}</span>,
    },
    {
      key: "actions",
      header: "Acciones",
      align: "center",
      width: "72px",
      render: (row) => row.applicationId
        ? (
          <button
            type="button"
            onClick={() => void openRecordHistory({
              applicationId: row.applicationId as number,
              applicantName: row.applicantName ?? "Postulante",
              applicationCode: row.applicationCode ?? `#${row.applicationId}`,
            })}
            title="Ver historial de envíos del expediente"
            aria-label="Ver historial de envíos del expediente"
            className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <History size={17} />
          </button>
        )
        : <span className="text-slate-300">—</span>,
    },
  ];

  const pendingHeaderActions: DataManagementHeaderAction[] = [
    {
      key: "send-selected",
      label: `Enviar seleccionados${selectedCount > 0 ? ` (${selectedCount})` : ""}`,
      icon: bulkSending === "selected" ? Loader2 : Send,
      onClick: openSelectedConfirm,
      disabled: loading || bulkSending !== null || selectedCount === 0,
      tooltip: "Enviar correo a los expedientes seleccionados en esta página.",
    },
    {
      key: "send-filtered",
      label: bulkSending === "filtered" ? "Enviando..." : "Enviar a todos los filtrados",
      icon: bulkSending === "filtered" ? Loader2 : Mail,
      onClick: openFilteredConfirm,
      disabled: loading || bulkSending !== null || meta.total === 0,
      tooltip: "Enviar correo a todos los expedientes pendientes que coinciden con los filtros actuales.",
    },
    {
      key: "refresh",
      label: loading ? "Actualizando..." : "Actualizar",
      icon: loading ? Loader2 : RefreshCw,
      onClick: () => void load(new AbortController().signal),
      disabled: loading,
    },
  ];
  const historyHeaderActions: DataManagementHeaderAction[] = [
    {
      key: "refresh-history",
      label: historyLoading ? "Actualizando..." : "Actualizar",
      icon: historyLoading ? Loader2 : RefreshCw,
      onClick: () => void loadHistory(new AbortController().signal),
      disabled: historyLoading,
    },
  ];

  const switchTab = (tab: ActiveTab) => {
    setActiveTab(tab);
    setMessage("");
    setError("");
    setHistoryError("");
  };

  return (
    <DataManagementShell
      title="Revisiones pendientes"
      description="Expedientes pendientes de revisión por Logística, Atención al Asociado y Comité."
      resultLabel={activeTab === "pending" ? "expediente pendiente" : "envío registrado"}
      resultCount={activeTab === "pending" ? meta.total : historyMeta.total}
      compactSpacing
      headerActions={activeTab === "pending" ? pendingHeaderActions : historyHeaderActions}
      filters={
        activeTab === "pending" ? (
          <DataFilterBar
            primaryFilters={primaryFilters}
            advancedFilters={advancedFilters}
            values={filters}
            onChange={updateFilters}
            onApply={() => setMeta((current) => ({ ...current, page: 1 }))}
            onClear={clearFilters}
            loading={loading}
            autoApply
          />
        ) : (
          <DataFilterBar
            primaryFilters={historyPrimaryFilters}
            advancedFilters={historyAdvancedFilters}
            values={historyFilters}
            onChange={updateHistoryFilters}
            onApply={() => setHistoryMeta((current) => ({ ...current, page: 1 }))}
            onClear={clearHistoryFilters}
            loading={historyLoading}
            autoApply
          />
        )
      }
    >
      <div className="mb-3 inline-flex w-full items-center gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-sm sm:w-auto">
        <button
          type="button"
          onClick={() => switchTab("pending")}
          className={`inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-bold transition sm:flex-none ${activeTab === "pending" ? "bg-[#FFF8E8] text-[#7F561E]" : "text-slate-500 hover:bg-slate-50"}`}
        >
          <Mail size={15} /> Pendientes
        </button>
        <button
          type="button"
          onClick={() => switchTab("history")}
          className={`inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-bold transition sm:flex-none ${activeTab === "history" ? "bg-[#FFF8E8] text-[#7F561E]" : "text-slate-500 hover:bg-slate-50"}`}
        >
          <History size={15} /> Historial de envíos
        </button>
      </div>

      {message ? <div className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">{message}</div> : null}
      {activeTab === "pending" && error ? (
        <div className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-700">
          <span>{error}</span>
          <button type="button" onClick={() => void load(new AbortController().signal)} className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-rose-700 shadow-sm">
            <RefreshCw size={13} /> Reintentar
          </button>
        </div>
      ) : null}

      {activeTab === "pending" ? (
        <>
          <DataTable
            data={items}
            columns={pendingColumns}
            rowKey={(row) => itemKey(row)}
            loading={loading}
            compact
            minWidth="1120px"
            emptyState={
              <DataEmptyState
                title="No hay expedientes pendientes de revisión"
                description={Object.values(filters).some(Boolean) ? "Ajusta los filtros para ampliar la búsqueda." : "No hay expedientes pendientes de revisión por Logística ni Atención al Asociado."}
                action={Object.values(filters).some(Boolean) ? <button type="button" onClick={clearFilters} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50"><RefreshCw size={15} /> Limpiar filtros</button> : undefined}
              />
            }
          />
          <DataPagination
            page={meta.page}
            pageSize={meta.pageSize}
            total={meta.total}
            totalPages={Math.max(1, meta.totalPages)}
            onPageChange={(next) => { setMeta((current) => ({ ...current, page: next })); setSelectedKeys(new Set()); }}
            onPageSizeChange={() => undefined}
            pageSizeOptions={[10]}
            className="mt-3"
            divider={false}
          />
        </>
      ) : (
        <>
          {historyError ? (
            <div className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-700">
              <span>{historyError}</span>
              <button type="button" onClick={() => void loadHistory(new AbortController().signal)} className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-rose-700 shadow-sm">
                <RefreshCw size={13} /> Reintentar
              </button>
            </div>
          ) : null}
          <DataTable
            data={historyItems}
            columns={historyColumns}
            rowKey={(row) => row.id}
            loading={historyLoading}
            compact
            minWidth="1080px"
            emptyState={
              <DataEmptyState
                title="Sin envíos registrados"
                description={Object.values(historyFilters).some(Boolean) ? "Ajusta los filtros para ampliar la búsqueda." : "Aún no se ha enviado ningún correo de revisión pendiente."}
                action={Object.values(historyFilters).some(Boolean) ? <button type="button" onClick={clearHistoryFilters} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50"><RefreshCw size={15} /> Limpiar filtros</button> : undefined}
              />
            }
          />
          <DataPagination
            page={historyMeta.page}
            pageSize={historyMeta.pageSize}
            total={historyMeta.total}
            totalPages={Math.max(1, historyMeta.totalPages)}
            onPageChange={(next) => setHistoryMeta((current) => ({ ...current, page: next }))}
            onPageSizeChange={() => undefined}
            pageSizeOptions={[10]}
            className="mt-3"
            divider={false}
          />
        </>
      )}

      {mounted && recordHistoryTarget ? createPortal(
        <div
          className="fixed inset-0 z-[999999] flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-labelledby="record-history-title"
          onMouseDown={(event) => { if (event.target === event.currentTarget) setRecordHistoryTarget(null); }}
        >
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-600">
                  <History size={20} />
                </span>
                <div>
                  <h2 id="record-history-title" className="text-lg font-bold text-slate-900">Historial de envíos</h2>
                  <p className="mt-0.5 text-sm text-slate-600">{recordHistoryTarget.applicantName} <span className="text-slate-400">·</span> {recordHistoryTarget.applicationCode}</p>
                  {!recordHistoryLoading && !recordHistoryError ? (
                    <p className="mt-1 text-xs font-semibold text-[#7F561E]">
                      {recordHistoryTotal > 0 ? `Enviado ${recordHistoryTotal} ${recordHistoryTotal === 1 ? "vez" : "veces"}` : "Aún no tiene envíos registrados"}
                    </p>
                  ) : null}
                </div>
              </div>
              <button type="button" onClick={() => setRecordHistoryTarget(null)} className="rounded-lg px-2 py-1 text-sm font-bold text-slate-500 hover:bg-slate-100">Cerrar</button>
            </div>

            <div className="mt-4 max-h-[60vh] overflow-y-auto rounded-xl border border-slate-200">
              {recordHistoryLoading ? (
                <div className="flex items-center justify-center gap-2 px-4 py-10 text-sm text-slate-500"><Loader2 size={18} className="animate-spin" /> Cargando historial...</div>
              ) : recordHistoryError ? (
                <div className="px-4 py-6 text-center text-sm text-rose-600">{recordHistoryError}</div>
              ) : recordHistoryItems.length === 0 ? (
                <div className="px-4 py-10 text-center text-sm text-slate-500">Sin envíos registrados para este expediente.</div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {recordHistoryItems.map((item) => (
                    <div key={item.id} className="flex flex-wrap items-start justify-between gap-2 px-4 py-3 text-sm">
                      <div className="space-y-1">
                        {item.areaLabel ? (
                          <span className={`inline-flex whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold ${areaBadgeClass(item.area)}`}>{item.areaLabel}</span>
                        ) : (
                          <p className="font-semibold text-slate-800">Área no registrada</p>
                        )}
                        <p className="text-xs text-slate-500">
                          {formatDateTime(item.sentAt, true)} · {item.sentBy ?? "Sistema"} · {item.mode ? MODE_LABELS[item.mode] ?? item.mode : "—"}
                        </p>
                        <p className="break-all text-xs text-slate-500">
                          <span className="font-semibold text-slate-400">Destinatarios:</span> {item.recipients.length > 0 ? item.recipients.join(", ") : "Sin destinatarios"}
                        </p>
                      </div>
                      <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                        {item.recipients.length > 0 ? `${item.recipients.length} destinatario${item.recipients.length === 1 ? "" : "s"}` : "Sin destinatarios"}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>,
        document.body,
      ) : null}

      {mounted && confirmState ? createPortal(
        <div
          className="fixed inset-0 z-[999999] flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pending-review-confirm-title"
          onMouseDown={(event) => { if (event.target === event.currentTarget && !confirming) setConfirmState(null); }}
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-start gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#FFF8E8] text-[#936B2E]">
                <Mail size={20} />
              </span>
              <div>
                <h2 id="pending-review-confirm-title" className="text-lg font-bold text-slate-900">Confirmar envío de correo</h2>
                <p className="mt-1 text-sm leading-5 text-slate-600">
                  Se enviará un <strong>correo recordatorio</strong> para que el área pueda revisar el expediente pendiente.
                </p>
              </div>
            </div>

            <div className="mt-4 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
              {confirmState.kind === "single" ? (
                <>
                  <p><span className="font-semibold text-slate-500">Postulante:</span> {confirmState.item.applicantName}</p>
                  <p><span className="font-semibold text-slate-500">Código:</span> {confirmState.item.applicationCode}</p>
                  <p><span className="font-semibold text-slate-500">Documento:</span> {confirmState.item.documentType} {confirmState.item.documentNumber}</p>
                  <p><span className="font-semibold text-slate-500">Área pendiente:</span> {confirmState.item.areaLabel}</p>
                </>
              ) : confirmState.kind === "selected" ? (
                <>
                  <p><span className="font-semibold text-slate-500">Expedientes seleccionados:</span> {confirmState.items.length}</p>
                  <ul className="list-disc space-y-1 pl-5 text-xs text-slate-600">
                    {confirmState.items.slice(0, 6).map((item) => (
                      <li key={itemKey(item)}>{item.applicantName} ({item.applicationCode}) — {item.areaLabel}</li>
                    ))}
                    {confirmState.items.length > 6 ? <li>Y {confirmState.items.length - 6} más…</li> : null}
                  </ul>
                </>
              ) : (
                <p><span className="font-semibold text-slate-500">Expedientes que coinciden con los filtros:</span> {confirmState.count}</p>
              )}
              <div className="rounded-xl border border-slate-200 bg-white p-3">
                <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Destinatarios</p>
                <p className="mt-1 text-xs text-slate-500">Por defecto se seleccionan los correos del área; puedes elegir otros o agregar nuevos.</p>
                <div className="mt-3 max-h-44 space-y-2 overflow-y-auto pr-1">
                  {PENDING_REVIEW_AREAS.map((area) => (
                    <div key={area}>
                      <p className={`text-[10px] font-bold uppercase tracking-wider ${areaTextClass(area)}`}>{PENDING_REVIEW_AREA_LABELS[area]}</p>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {PENDING_REVIEW_RECIPIENTS[area].map((email) => (
                          <label key={email} className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-medium transition ${selectedRecipients.includes(email) ? "border-[#D9B96A] bg-[#FFF8E8] text-[#7F561E]" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
                            <input type="checkbox" checked={selectedRecipients.includes(email)} onChange={() => toggleRecipient(email)} className="h-3.5 w-3.5 accent-[#C5A059]" />
                            {email}
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
                {customRecipients.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {customRecipients.map((email) => (
                      <span key={email} className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700">
                        {email}
                        <button type="button" aria-label={`Quitar ${email}`} onClick={() => setCustomRecipients((current) => current.filter((item) => item !== email))} className="font-bold text-sky-500 hover:text-sky-800">×</button>
                      </span>
                    ))}
                  </div>
                ) : null}
                <div className="mt-2 flex gap-2">
                  <input
                    type="email"
                    value={customRecipientInput}
                    onChange={(event) => { setCustomRecipientInput(event.target.value); setRecipientError(""); }}
                    onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addCustomRecipient(); } }}
                    placeholder="Agregar otro correo..."
                    aria-label="Agregar destinatario"
                    className="h-8 min-w-0 flex-1 rounded-lg border border-slate-200 px-2.5 text-xs text-slate-700 outline-none focus:border-[#C5A059]"
                  />
                  <button type="button" onClick={addCustomRecipient} className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-700 hover:bg-slate-100">Agregar</button>
                </div>
                {recipientError ? <p className="mt-1.5 text-xs font-semibold text-rose-600">{recipientError}</p> : null}
                <p className="mt-2 text-xs font-medium text-slate-500">Se enviará a {selectedRecipients.length + customRecipients.length} destinatario{selectedRecipients.length + customRecipients.length === 1 ? "" : "s"}.</p>
              </div>
              <p className="text-xs text-slate-500">El envío quedará registrado en el historial con fecha, hora, área y usuario.</p>
            </div>

            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setConfirmState(null)}
                disabled={confirming}
                className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void confirmSend()}
                disabled={confirming || selectedRecipients.length + customRecipients.length === 0}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#C5A059] px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#a67c00] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {confirming ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                {confirming ? "Enviando..." : "Sí, enviar correo"}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      ) : null}
    </DataManagementShell>
  );
}
