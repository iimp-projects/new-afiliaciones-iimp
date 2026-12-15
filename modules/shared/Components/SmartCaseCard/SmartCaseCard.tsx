"use client";

import { useState, useRef, useEffect } from "react";
import { useRouter } from "next/navigation";
import { 
    MoreVertical, CheckCircle2, Clock, XCircle, 
    MinusCircle, AlertCircle, AlertTriangle, Eye, Users, Send, Mail, CreditCard, Coins, Phone, User, GraduationCap, KeyRound, Pencil, Hash, IdCard, Wallet
} from "lucide-react";
import { canManagePortalAccess, type SmartCaseCardProps } from "./types";
import { FallbackAvatar } from "./FallbackAvatar";
import { DynamicIcon } from "@/modules/layout/Utils/DynamicIcon";
import { PortalAccessManager } from "@/modules/afiliaciones/expedientes/Components/Drawer/Tabs/PortalAccessManager";

const StatusIcon = ({ status, className = "" }: { status: string; className?: string }) => {
  if (status === "person") return <User size={14} className={className} strokeWidth={2.5} />;
  if (status === "graduation") return <GraduationCap size={14} className={className} strokeWidth={2.5} />;
  // Mapeo de Nuevos Estados del Backend
  if (status === "APPROVED") return <CheckCircle2 size={14} className={className} strokeWidth={2.5} />;
  if (status === "UNDER_EVALUATION" || status === "RESOLVED") return <Clock size={14} className={className} strokeWidth={2.5} />;
  if (status === "REJECTED") return <XCircle size={14} className={className} strokeWidth={2.5} />;
  if (status === "PENDING") return <MinusCircle size={14} className={className} strokeWidth={2.5} />;
  if (status === "OBSERVED") return <AlertCircle size={14} className={className} strokeWidth={2.5} />;

  // Mapeo Gráfico (Legacy / Primary Badge)
  if (status === "check") return <CheckCircle2 size={14} className={className} strokeWidth={2.5} />;
  if (status === "pending" || status === "clock") return <Clock size={14} className={className} strokeWidth={2.5} />;
  if (status === "error") return <XCircle size={14} className={className} strokeWidth={2.5} />;
  if (status === "dash") return <MinusCircle size={14} className={className} strokeWidth={2.5} />;
  if (status === "review" || status === "alert") return <AlertCircle size={14} className={className} strokeWidth={2.5} />;
  
  return null;
};

export function SmartCaseCard({ 
  data, 
  onClick, 
  onEdit,
  editLabel = "Editar datos",
  onGenerateCode,
  onManageAccess,
  onViewCarnet,
  onManualPayment,
  onViewAvales, 
  onCreateQuota,
  onNotifyCommittee, 
  onSendPaymentMethods,
  onSendNiubizPayment,
  canManageNotifications = false,
}: SmartCaseCardProps) {
  const { identity, primaryBadge, atomicValidations, metadata, topBorderColorClass, subStatus, operationalAlerts, hideContactDetails } = data;
  const isExpedienteLayout = data.rowLayout === "expediente";
  const portalAccessAvailable = canManagePortalAccess(data.generalStatus);
  
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [accessManagerOpen, setAccessManagerOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const router = useRouter();

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsMenuOpen(false);
      }
    };

    if (isMenuOpen) document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isMenuOpen]);

  return (
    <article
      onClick={onClick}
      className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200 relative flex flex-col hover:shadow-md transition-all duration-300 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-primary/50 overflow-visible"
    >
      {topBorderColorClass && (
        <div className={`absolute top-0 left-0 w-full h-1.5 rounded-t-2xl ${topBorderColorClass}`}></div>
      )}

      {/* HEADER: ESTADO Y SUB-ESTADO UNIDOS EN UNA SOLA CAJA VISUAL */}
      <div className={`flex items-start justify-between mt-1 relative ${hideContactDetails ? "mb-5" : "mb-6"}`}>
        {primaryBadge && (
            <div className={`flex flex-col w-max px-2.5 py-1 rounded-lg ${primaryBadge.colorClass}`}>
            <div className="flex items-center gap-1.5">
              <StatusIcon status={primaryBadge.icon} className="shrink-0" />
              <span className="text-[11px] font-semibold uppercase tracking-wider">{primaryBadge.label}</span>
            </div>
            {subStatus && (
              <span className="mt-0.5 text-[10px] font-normal opacity-80">
                {subStatus}
              </span>
            )}
          </div>
        )}

        {/* MENÚ 3 PUNTITOS */}
        <div ref={menuRef} className="absolute -top-1 -right-2 z-50">
          <button 
            className="text-slate-400 hover:text-slate-600 hover:bg-slate-100 p-1.5 rounded-lg transition-colors"
            onClick={(e) => { e.stopPropagation(); setIsMenuOpen(!isMenuOpen); }}
          >
            <MoreVertical size={20} strokeWidth={2.5} />
          </button>
          
          {isMenuOpen && (
            <div className="absolute right-0 top-full mt-1 w-64 bg-white border border-slate-100 rounded-xl shadow-[0_10px_40px_-15px_rgba(0,0,0,0.2)] py-1.5 z-[100] animate-in fade-in zoom-in-95">
              
              {/* 1. Ver Expediente */}
              <button onClick={(e) => { e.stopPropagation(); setIsMenuOpen(false); onClick?.(); }} className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50 hover:text-[#C5A059] transition-colors outline-none">
                <Eye size={15} strokeWidth={2.5} /> Ver expediente
              </button>

              {onCreateQuota && (
                <button onClick={(e) => { e.stopPropagation(); setIsMenuOpen(false); onCreateQuota(); }} className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50 hover:text-[#C5A059] transition-colors outline-none">
                  <Coins size={15} strokeWidth={2.5} /> Gestionar cuotas
                </button>
              )}

              {onEdit && (
                <button onClick={(e) => { e.stopPropagation(); setIsMenuOpen(false); onEdit(); }} className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50 hover:text-[#C5A059] transition-colors outline-none">
                  <Pencil size={15} strokeWidth={2.5} /> {editLabel}
                </button>
              )}

              {onViewCarnet && (
                <button onClick={(e) => { e.stopPropagation(); setIsMenuOpen(false); onViewCarnet(); }} className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50 hover:text-[#C5A059] transition-colors outline-none">
                  <IdCard size={15} strokeWidth={2.5} /> Carné virtual
                </button>
              )}

              {onManageAccess && (
                <button onClick={(e) => { e.stopPropagation(); setIsMenuOpen(false); onManageAccess(); }} className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50 hover:text-[#C5A059] transition-colors outline-none">
                  <KeyRound size={15} strokeWidth={2.5} /> Gestionar acceso
                </button>
              )}

              {onGenerateCode && (
                <button onClick={(e) => { e.stopPropagation(); setIsMenuOpen(false); onGenerateCode(); }} className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50 hover:text-[#C5A059] transition-colors outline-none">
                  <Hash size={15} strokeWidth={2.5} /> Generar código
                </button>
              )}

              {onManualPayment && (
                <button onClick={(e) => { e.stopPropagation(); setIsMenuOpen(false); onManualPayment(); }} className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50 hover:text-[#C5A059] transition-colors outline-none">
                  <CreditCard size={15} strokeWidth={2.5} /> Registrar pago manual
                </button>
              )}

              {canManageNotifications && (
                <>
                  {/* 2. Revisar Avales (Deshabilitable para Estudiantes) */}
              <button 
                onClick={(e) => { 
                  e.stopPropagation(); 
                  if (onViewAvales) {
                    setIsMenuOpen(false); 
                    onViewAvales(); 
                  }
                }} 
                className={`w-full flex items-start gap-2.5 px-4 py-2.5 text-sm font-bold outline-none transition-colors ${
                  !onViewAvales 
                    ? "text-slate-300 cursor-not-allowed bg-slate-50" 
                    : "text-slate-600 hover:bg-slate-50 hover:text-[#C5A059]"
                }`}
              >
                <Users size={15} className="mt-0.5 shrink-0" strokeWidth={2.5} /> 
                <div className="flex flex-col items-start text-left">
                  <span>Revisar Avales</span>
                  {!onViewAvales && (
                    <span className="text-[9px] font-semibold text-slate-400 leading-tight mt-0.5">
                      No aplica para la modalidad Estudiante
                    </span>
                  )}
                </div>
              </button>

              {isExpedienteLayout && data.rawId && <button
                disabled={!portalAccessAvailable}
                onClick={portalAccessAvailable ? (e) => { e.stopPropagation(); setIsMenuOpen(false); setAccessManagerOpen(true); } : undefined}
                className={`w-full flex items-start gap-2.5 px-4 py-2.5 text-sm font-bold transition-colors outline-none ${portalAccessAvailable ? "text-slate-600 hover:bg-slate-50 hover:text-[#C5A059]" : "cursor-not-allowed bg-slate-50 text-slate-300"}`}
              >
                <KeyRound size={15} className="mt-0.5 shrink-0" strokeWidth={2.5} />
                <div className="flex flex-col items-start text-left">
                  <span>Gestionar acceso al portal</span>
                  {!portalAccessAvailable && <span className="mt-0.5 text-[9px] font-semibold leading-tight text-slate-400">Disponible cuando el expediente esté completado</span>}
                </div>
              </button>}
                </>
              )}

              {canManageNotifications && (
                <>
                  <div className="h-px bg-slate-100 my-1 mx-2"></div>

                  {/* 3. Notificar al Comité (Deshabilitable condicional) */}
              <button 
                onClick={(e) => { 
                  e.stopPropagation(); 
                  if (onNotifyCommittee) {
                    setIsMenuOpen(false); 
                    onNotifyCommittee(); 
                  }
                }} 
                className={`w-full flex items-start gap-2.5 px-4 py-2.5 text-sm font-bold outline-none transition-colors ${
                  !onNotifyCommittee 
                    ? "text-slate-300 cursor-not-allowed bg-slate-50" 
                    : "text-slate-600 hover:bg-indigo-50 hover:text-indigo-600"
                }`}
              >
                <Send size={15} className="mt-0.5 shrink-0" strokeWidth={2.5} /> 
                <div className="flex flex-col items-start text-left">
                  <span>Notificar al Comité</span>
                  {!onNotifyCommittee && (
                    <span className="text-[9px] font-semibold text-slate-400 leading-tight mt-0.5 pr-2">
                      Habilitado cuando las demás áreas aprueben
                    </span>
                  )}
                </div>
              </button>

                  {/* 4. Enviar métodos de pago manual */}
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      if (onSendPaymentMethods) {
                        setIsMenuOpen(false);
                        onSendPaymentMethods();
                      }
                    }}
                    className={`w-full flex items-start gap-2.5 px-4 py-2.5 text-sm font-bold outline-none transition-colors ${
                      !onSendPaymentMethods
                        ? "text-slate-300 cursor-not-allowed bg-slate-50"
                        : "text-slate-600 hover:bg-emerald-50 hover:text-emerald-700"
                    }`}
                  >
                    <CreditCard size={15} className="mt-0.5 shrink-0" strokeWidth={2.5} />
                    <div className="flex flex-col items-start text-left">
                      <span>Enviar métodos de pago manual</span>
                      {!onSendPaymentMethods && (
                        <span className="text-[9px] font-semibold text-slate-400 leading-tight mt-0.5 pr-2">
                          Disponible cuando el expediente esté apto para pago
                        </span>
                      )}
                    </div>
                  </button>

                  {/* 5. Enviar método de pago Niubiz */}
                  {onSendNiubizPayment && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsMenuOpen(false);
                        onSendNiubizPayment();
                      }}
                      className="w-full flex items-start gap-2.5 px-4 py-2.5 text-sm font-bold outline-none transition-colors text-slate-600 hover:bg-sky-50 hover:text-sky-700"
                    >
                      <Wallet size={15} className="mt-0.5 shrink-0" strokeWidth={2.5} />
                      <div className="flex flex-col items-start text-left">
                        <span>Enviar método de pago Niubiz</span>
                      </div>
                    </button>
                  )}

                </>
              )}

            </div>
          )}
        </div>
      </div>

      {operationalAlerts && operationalAlerts.total > 0 && <button type="button" onClick={(event) => { event.stopPropagation(); window.location.assign(`/intranet/alertas?applicationId=${data.rawId}`); }} className={`-mt-3 mb-4 inline-flex w-max items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[10px] font-bold ${operationalAlerts.highestSeverity === "CRITICAL" ? "border-red-200 bg-red-50 text-red-700" : "border-amber-200 bg-amber-50 text-amber-800"}`} title="Ver alertas operativas"><AlertTriangle size={13} />{operationalAlerts.highestSeverity === "CRITICAL" ? `${operationalAlerts.critical} alerta${operationalAlerts.critical === 1 ? "" : "s"} crítica${operationalAlerts.critical === 1 ? "" : "s"}` : `${operationalAlerts.total} alerta${operationalAlerts.total === 1 ? "" : "s"}`}</button>}

      {/* IDENTIDAD DEL POSTULANTE */}
      <div className={`flex items-center gap-4 ${hideContactDetails ? "mb-5" : "mb-6"}`}>
        <div className="w-[56px] h-[56px] shrink-0 rounded-full overflow-hidden border border-slate-100 relative">
          {identity.avatarUrl && !avatarFailed ? (
            <img src={identity.avatarUrl} onError={() => setAvatarFailed(true)} alt={identity.title} className="w-full h-full object-cover" />
          ) : (
            <FallbackAvatar identifier={data.trackingCode} initials={identity.fallbackInitials} size={56} />
          )}
        </div>
        <div className="flex flex-col min-w-0">
          <h3 className="text-[14px] font-semibold text-slate-800 leading-tight capitalize line-clamp-2" title={identity.title}>
            {identity.title.toLowerCase()}
          </h3>
          <p className="text-[11px] font-normal text-slate-500 mt-1">{identity.categoryBadge?.label}</p>
          <p className="mt-0.5 text-[10px] font-normal text-slate-400 font-mono break-words [overflow-wrap:anywhere]">{identity.subtitle}</p>
          {!hideContactDetails && identity.email && <p className="mt-0.5 flex min-w-0 items-center gap-1 text-[10px] font-medium text-slate-500 break-words [overflow-wrap:anywhere]"><Mail size={11} className="shrink-0" /><span className="min-w-0 break-words [overflow-wrap:anywhere]">{identity.email}</span></p>}
          {!hideContactDetails && identity.phone && <p className="mt-0.5 flex items-center gap-1 text-[10px] font-medium text-slate-500"><Phone size={11} className="shrink-0" />{identity.phone}</p>}
        </div>
      </div>

      {/* VALIDACIONES ATÓMICAS */}
      {atomicValidations && (
        <div className={`flex flex-col flex-grow ${hideContactDetails ? "mb-4 gap-3" : "mb-5 gap-3.5"}`}>
          {atomicValidations.map((val, idx) => (
            <div key={idx} className={`w-full ${isExpedienteLayout ? "grid grid-cols-[84px_max-content_minmax(0,1fr)] items-center gap-x-1" : "grid grid-cols-[90px_minmax(0,1fr)_auto] items-center gap-x-1"} ${(isExpedienteLayout ? idx === 3 : val.label === "Inscripción") ? "mt-2" : ""}`}>
              
              {/* Columna 1: Icono e Identificador del Área */}
              <div className="flex min-w-0 items-center gap-1.5">
                <DynamicIcon name={val.icon} size={15} className="text-slate-500 shrink-0" />
                <span className="text-left text-[12px] font-medium leading-tight text-slate-600 whitespace-nowrap">{!isExpedienteLayout && val.label === "Miembro desde" ? "Desde" : val.label}</span>
              </div>
              
              {/* Columna 2: Estado */}
              <div className="flex min-w-0 items-center justify-start">
                <span title={val.tooltip} className={`${isExpedienteLayout ? "max-w-[125px] gap-0.5 rounded-md px-1 py-0.5" : "max-w-full gap-0.5 rounded-md px-1 py-0.5"} inline-flex min-w-0 items-start justify-start text-left text-[10px] font-bold leading-tight ${val.statusColorClass} ${!isExpedienteLayout && ["Código", "Miembro desde", "Inscripción"].includes(val.label) ? "whitespace-nowrap" : "whitespace-normal break-words [overflow-wrap:anywhere]"}`}>
                  <StatusIcon status={val.status} className="w-3 h-3 shrink-0" />
                  <span className="min-w-0 break-words [overflow-wrap:anywhere]">{val.statusLabel}</span>
                </span>
              </div>

              {/* Columna 3: Nombre del Auditor + HORA DE LA ACCIÓN */}
              {val.assignee && (
              <div className={`flex min-w-0 flex-1 items-center justify-end pl-1 ${isExpedienteLayout ? "flex-col text-[10px]" : "min-w-[72px] max-w-[110px] flex-col"} ${!isExpedienteLayout && val.label === "Inscripción" ? "whitespace-nowrap" : ""}`}>
                {val.assignee ? (
                  isExpedienteLayout ? (
                    <>
                      <span className="min-w-0 max-w-full font-medium text-slate-500 text-right leading-tight" title={val.assignee.name}>
                        {val.assignee.name}
                      </span>
                      {val.assignee.timeRelative && (
                        <span className="mt-0.5 max-w-full whitespace-nowrap text-right text-[9px] font-bold leading-tight text-slate-400" title={val.assignee.timeRelative}>
                          {val.assignee.timeRelative}
                        </span>
                      )}
                    </>
                  ) : (
                    <>
                      <span className="text-[10px] font-medium text-slate-500 text-right leading-tight" title={val.assignee.name}>
                        {val.assignee.name}
                      </span>
                      {val.assignee.timeRelative && (
                        <span className="mt-0.5 text-right text-[9px] font-bold text-slate-400">
                          {val.assignee.timeRelative}
                        </span>
                      )}
                    </>
                  )
                ) : null}
              </div>
              )}
              
            </div>
          ))}
        </div>
      )}

      {/* FOOTER */}
      <div className={`flex items-center gap-1.5 border-t border-slate-100 mt-auto text-[10px] font-normal text-slate-400 ${hideContactDetails ? "pt-3" : "pt-4"}`}>
        <Clock size={14} className="text-slate-400" /> {metadata.lastUpdatedRelative}
      </div>

      {isExpedienteLayout && data.rawId && portalAccessAvailable && <PortalAccessManager applicationId={data.rawId} open={accessManagerOpen} onClose={() => setAccessManagerOpen(false)} onAccessChanged={() => router.refresh()} />}

    </article>
  );
}
