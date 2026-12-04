"use client";

import { MoreHorizontal, Clock, Flag, CheckCircle2, XCircle, MinusCircle, AlertCircle } from "lucide-react";
import { useState } from "react";
import type { SmartCaseCardProps } from "./types";
import { FallbackAvatar } from "./FallbackAvatar";

// Sub-componente actualizado para renderizar los iconos circulares de las áreas
const StatusIcon = ({ status }: { status: string }) => {
  if (status === "APPROVED" || status === "check") return <div className="w-5 h-5 rounded-full bg-emerald-500 flex items-center justify-center shadow-sm"><CheckCircle2 size={14} className="text-white" strokeWidth={3} /></div>;
  if (status === "UNDER_EVALUATION" || status === "RESOLVED" || status === "pending") return <div className="w-5 h-5 rounded-full bg-amber-500 flex items-center justify-center shadow-sm"><Clock size={13} className="text-white" strokeWidth={3} /></div>;
  if (status === "REJECTED" || status === "error") return <div className="w-5 h-5 rounded-full bg-red-500 flex items-center justify-center shadow-sm"><XCircle size={14} className="text-white" strokeWidth={3} /></div>;
  if (status === "PENDING" || status === "dash") return <div className="w-5 h-5 rounded-full bg-slate-300 flex items-center justify-center shadow-sm"><MinusCircle size={14} className="text-white" strokeWidth={3} /></div>;
  if (status === "OBSERVED" || status === "review" || status === "alert") return <div className="w-5 h-5 rounded-full bg-orange-500 flex items-center justify-center shadow-sm"><AlertCircle size={14} className="text-white" strokeWidth={3} /></div>;
  
  return null;
};

const priorityColors = { low: "text-slate-300", medium: "text-blue-400", high: "text-amber-500", critical: "text-red-500" };

export function SmartCaseRow({ data, onClick }: SmartCaseCardProps) {
  const { identity, primaryBadge, atomicValidations, metadata } = data;
  const isExpedienteLayout = data.rowLayout === "expediente";
  const [avatarFailed, setAvatarFailed] = useState(false);

  return (
    <div onClick={onClick} className="group flex items-center bg-white border-b border-slate-200 hover:bg-slate-50 transition-colors duration-200 px-6 py-4 cursor-pointer">
      
      {/* 1. Identity (Foto y Nombres) */}
      <div className="flex items-center gap-4 w-[350px] shrink-0">
        <div className="relative">
          {identity.avatarUrl && !avatarFailed ? (
            <img src={identity.avatarUrl} onError={() => setAvatarFailed(true)} alt="" className="w-10 h-10 rounded-xl object-cover shadow-sm" />
          ) : (
            <FallbackAvatar identifier={data.trackingCode} initials={identity.fallbackInitials} size={40} />
          )}
          {identity.categoryBadge && (
            <div className={`absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full border-2 border-white ${identity.categoryBadge.colorClass}`} title={identity.categoryBadge.label} />
          )}
        </div>
        <div className="flex flex-col overflow-hidden pr-4">
          <span className={`text-sm text-slate-800 truncate ${isExpedienteLayout ? "font-black" : "font-semibold"}`} title={identity.title}>{identity.title}</span>
          <span className={`text-[11px] text-slate-400 font-mono tracking-wide ${isExpedienteLayout ? "font-bold" : "font-normal"}`}>{data.trackingCode}</span>
        </div>
      </div>

      {/* 2. Primary Badge (Ej. PAGADO, OBSERVADO) */}
      <div className="w-[180px] shrink-0 px-4">
        {primaryBadge ? (
          <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] tracking-widest border truncate max-w-full ${isExpedienteLayout ? "font-black" : "font-semibold"} ${primaryBadge.colorClass}`} title={primaryBadge.label}>
            <StatusIcon status={primaryBadge.icon} />
            <span className="truncate ml-1">{primaryBadge.label}</span>
          </span>
        ) : (
          <span className="text-[10px] font-bold text-slate-400">---</span>
        )}
      </div>

      {/* 3. Validaciones Atómicas (LOG, ASI, COM, TES) */}
      <div className="flex-1 px-8 min-w-[200px] flex items-center gap-4">
        {atomicValidations?.map((validation, idx) => (
          <div key={idx} className="flex items-center gap-2" title={validation.tooltip ?? validation.label}>
            <StatusIcon status={validation.status} />
          </div>
        ))}
      </div>

      {/* 4. Metadatos & Asignado */}
      <div className="flex items-center justify-end gap-6 shrink-0 ml-auto pl-4">
        
        {metadata.priority !== 'low' && (
          <div title={`Prioridad: ${metadata.priority}`}> 
            <Flag size={14} className={`${priorityColors[metadata.priority]} fill-current`} />
          </div>
        )}
        
        {/* Asignado a */}
        <div className="flex items-center gap-2 w-24 justify-end" title={`Asignado a: ${metadata.assignedTo?.name || 'Sin asignar'}`}>
          <span className={`text-[11px] tracking-widest uppercase truncate ${isExpedienteLayout ? "font-black" : "font-medium"} ${metadata.assignedTo?.name === 'SIN ASIGNAR' ? 'text-slate-300' : 'text-slate-700'}`}>
            {metadata.assignedTo?.name || 'SIN ASIGNAR'}
          </span>
        </div>

        {/* Tiempo */}
        <span className={`flex items-center gap-1.5 text-[11px] text-slate-400 uppercase tracking-wider w-24 justify-end ${isExpedienteLayout ? "font-bold" : "font-normal"}`}>
          <Clock size={12} /> {metadata.lastUpdatedRelative.replace("Hace ", "")}
        </span>

        {/* Menú */}
        <button className="p-1.5 text-slate-300 hover:text-slate-700 hover:bg-slate-200 rounded-md transition-colors" onClick={(e) => { e.stopPropagation(); }}>
          <MoreHorizontal size={18} />
        </button>
      </div>
      
    </div>
  );
}
