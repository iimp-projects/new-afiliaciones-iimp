/* eslint-disable @typescript-eslint/no-explicit-any -- adapter boundary for the existing shared card contract. */
import { shouldShowEvaluationContext, type AtomicValidation, type AtomicValidationStatus, type PrimaryBadgeIcon, type SmartCaseCardData } from "@/modules/shared/Components/SmartCaseCard/types";
import { formatCalendarDate, formatPeruDate } from "@/modules/shared/Utils/formatPeruDateTime";
import { documentTypeLabel } from "@/modules/shared/Utils/documentType";
import { formatFullName } from "@/modules/shared/Utils/personName";
import { paymentOriginLabel } from "@/modules/afiliaciones/payments/Models/PaymentOrigin";
import {
  resolveInstitutionalCodeView,
  resolvePendingQuotaSummary,
} from "../Services/associateInstitutionalSummary";

const MEMBERSHIP_PALETTE: Record<string, { border: string; badge: string }> = {
  A: { border: "bg-[#B58B35]", badge: "bg-[#FFF4DE] text-[#9A6A1F]" },
  E: { border: "bg-[#4F6BD8]", badge: "bg-[#EEF2FF] text-[#4F46B8]" },
  V: { border: "bg-emerald-600", badge: "bg-emerald-50 text-emerald-700" },
  H: { border: "bg-purple-600", badge: "bg-purple-50 text-purple-700" },
  T: { border: "bg-cyan-600", badge: "bg-cyan-50 text-cyan-700" },
  X: { border: "bg-amber-500", badge: "bg-amber-50 text-amber-700" },
  R: { border: "bg-rose-500", badge: "bg-rose-50 text-rose-700" },
  U: { border: "bg-red-600", badge: "bg-red-50 text-red-700" },
  F: { border: "bg-slate-500", badge: "bg-slate-100 text-slate-700" },
};

function toQuotaDate(quota: any): Date | null {
  const value = quota?.periodStart ?? quota?.paidAt;
  if (value) {
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isNaN(date.getTime())) return date;
  }
  return typeof quota?.year === "number" && Number.isFinite(quota.year) ? new Date(Date.UTC(quota.year, 0, 1)) : null;
}

function resolveFirstQuotaDate(person: any): Date | null {
  const quotas: any[] = Array.isArray(person?.quotas) ? person.quotas : [];
  const allDates = quotas.map(toQuotaDate).filter((date): date is Date => date !== null);
  if (allDates.length === 0) return null;
  const membershipDates = quotas
    .filter((quota) => quota?.concept === "CUOTA")
    .map(toQuotaDate)
    .filter((date): date is Date => date !== null);
  return (membershipDates.length > 0 ? membershipDates : allDates).reduce((earliest, date) => (date < earliest ? date : earliest));
}

function dateValue(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date;
}

function filterQuotasForHistoricalCode(quotas: any[], code: string | null): any[] {
  if (!code) return quotas;
  const normalizedCode = code.trim().padStart(5, "0");
  return quotas.filter((quota) => {
    if (!quota?.institutionalCode) return true;
    return String(quota.institutionalCode).trim().padStart(5, "0") === normalizedCode;
  });
}

function resolveHistoricalMembershipDate(quotas: any[]): { date: Date; source: "INSCRIPCION" | "PAID_CUOTA" } | null {
  const inscriptionDates = quotas
    .filter((quota) => quota?.concept === "INSCRIPCION")
    .map((quota) => dateValue(quota?.paidAt) ?? dateValue(quota?.periodStart))
    .filter((date): date is Date => date !== null);
  if (inscriptionDates.length > 0) {
    return { date: inscriptionDates.reduce((earliest, date) => (date < earliest ? date : earliest)), source: "INSCRIPCION" };
  }
  const paidCuotaDates = quotas
    .filter((quota) => quota?.concept === "CUOTA")
    .map((quota) => dateValue(quota?.paidAt))
    .filter((date): date is Date => date !== null);
  if (paidCuotaDates.length > 0) {
    return { date: paidCuotaDates.reduce((earliest, date) => (date < earliest ? date : earliest)), source: "PAID_CUOTA" };
  }
  return null;
}

function resolveSieInscription(person: any): any | null {
  const quotas: any[] = Array.isArray(person?.quotas) ? person.quotas : [];
  const inscriptions = quotas.filter((quota) => quota?.concept === "INSCRIPCION");
  if (inscriptions.length === 0) return null;
  const paid = inscriptions
    .filter((quota) => dateValue(quota?.paidAt) !== null)
    .sort((left, right) => (dateValue(left.paidAt)!.getTime() - dateValue(right.paidAt)!.getTime()));
  if (paid.length > 0) return paid[0];
  const dated = inscriptions
    .filter((quota) => dateValue(quota?.periodStart) !== null)
    .sort((left, right) => (dateValue(left.periodStart)!.getTime() - dateValue(right.periodStart)!.getTime()));
  return dated[0] ?? inscriptions[0];
}

export class AsociadosMapper {
  static toCardData(user: any): SmartCaseCardData {
    const isHistorical = user.source === "SIE_HISTORICAL";
    const categoryCode = user.membershipCategory?.code ?? null;
    const categoryName = user.membershipCategory?.name ?? null;
    const isStudent = user.role?.slug === "ASOCIADO_ESTUDIANTE" || categoryCode === "E";
    const applications = user.person?.applications ?? [];
    const application = applications.find((item: any) => item.status === "COMPLETED") ?? applications[0];
    const completion = application?.history?.find((item: any) => item.newStatus === "COMPLETED");
    const paidPayment = application?.payments?.find((item: any) => item.status === "PAID");
    const rawSieQuotas: any[] = Array.isArray(user.person?.quotas) ? user.person.quotas : [];
    const sieQuotas = isHistorical
      ? filterQuotasForHistoricalCode(rawSieQuotas, user.institutionalCode ?? user.sieCode ?? null)
      : rawSieQuotas;
    const quotaPerson = { ...user.person, quotas: sieQuotas };
    const firstQuotaDate = resolveFirstQuotaDate(quotaPerson);
    const historicalDate = isHistorical ? resolveHistoricalMembershipDate(sieQuotas) : null;
    const memberSince = isHistorical ? historicalDate?.date ?? null : firstQuotaDate ?? completion?.createdAt ?? application?.updatedAt;
    const memberSinceLabel = historicalDate
      ? formatCalendarDate(historicalDate.date)
      : firstQuotaDate
        ? formatCalendarDate(firstQuotaDate)
        : memberSince
          ? formatPeruDate(memberSince)
          : null;
    const memberSinceDisplay = memberSinceLabel ?? (isHistorical ? "Sin fecha histórica" : "No registrado");
    const memberSinceSource = isHistorical
      ? historicalDate?.source === "PAID_CUOTA" ? "SIE" : historicalDate ? "SIE" : undefined
      : firstQuotaDate ? "SIE" : "IIMP";
    const memberSinceTooltip = historicalDate?.source === "PAID_CUOTA"
      ? "Fecha referencial basada en la primera cuota histórica pagada registrada en el SIE"
      : undefined;
    const sieInscription = resolveSieInscription(quotaPerson);
    const historicalInscriptionPaid = isHistorical && dateValue(sieInscription?.paidAt) !== null;
    const historicalInscriptionPending = isHistorical && !historicalInscriptionPaid && sieInscription?.accountingStatus === "PENDIENTE";
    const historicalInscriptionFree = isHistorical && !historicalInscriptionPaid && sieInscription?.amount != null && Number(sieInscription.amount) === 0;
    const paymentOrigin = paidPayment ? paymentOriginLabel(paidPayment) : "";
    const isInscriptionPaid = !isStudent && Boolean(paidPayment || historicalInscriptionPaid);
    const inscriptionLabel = isStudent
      ? "Gratuita"
      : paidPayment
        ? `Pagada · ${paymentOrigin}`
        : historicalInscriptionPaid
          ? "Pagada · SIE"
          : historicalInscriptionFree
            ? "Gratuita"
            : historicalInscriptionPending
              ? "Pendiente"
              : isHistorical
                ? "Sin información histórica"
                : "Sin información";
    const inscriptionStatus: AtomicValidationStatus = isStudent || isInscriptionPaid || historicalInscriptionFree ? "check" : historicalInscriptionPending ? "pending" : "dash";
    const inscriptionColor = isStudent || isInscriptionPaid || historicalInscriptionFree
      ? "bg-emerald-50 text-emerald-700"
      : historicalInscriptionPending
        ? "bg-amber-50 text-amber-700"
        : "bg-slate-100 text-slate-600";
    const inscriptionAmount = isStudent
      ? undefined
      : paidPayment
        ? `S/ ${Number(paidPayment.totalAmount).toFixed(2)}`
        : sieInscription?.amount != null
          ? `${sieInscription.currency ?? "S/"} ${Number(sieInscription.amount).toFixed(2)}`
          : undefined;
    const fullName = formatFullName(user.person?.firstName, user.person?.paternalLastName, user.person?.maternalLastName);
    const initials = `${user.person?.firstName?.charAt(0) ?? ""}${user.person?.paternalLastName?.charAt(0) ?? ""}`.toUpperCase();
    const documentNumber = user.person?.documentNumber ?? "No registrado";
    const institutional = resolveInstitutionalCodeView(user);
    const institutionalCode = institutional.code;
    const pendingQuota = resolvePendingQuotaSummary(sieQuotas);
    const hasMembershipQuotas = sieQuotas.some((quota) => quota?.concept === "CUOTA");
    const code = isHistorical ? (institutionalCode ?? documentNumber) : documentNumber;
    const documentType = user.person?.documentType;
    const primaryContact = user.person?.contacts?.find((contact: any) => contact.isPrimary) ?? user.person?.contacts?.[0];
    const academicUniversity = user.person?.academicInfos?.[0]?.university?.name;
    const badgeLabel = categoryName ? `Asociado ${categoryName}` : isStudent ? "Asociado Estudiante" : "Asociado Activo";
    const palette = MEMBERSHIP_PALETTE[categoryCode ?? (isStudent ? "E" : "A")] ?? MEMBERSHIP_PALETTE.A;
    const primaryBadge = { label: badgeLabel, icon: (isStudent ? "graduation" : "person") as PrimaryBadgeIcon, colorClass: palette.badge };
    const institutionalLabel = institutional.status === "CONFIRMED"
      ? institutional.code ?? "No disponible"
      : institutional.status === "PENDING"
        ? "Pendiente de asignación"
        : "No disponible";
    const institutionalStatus: AtomicValidationStatus =
      institutional.status === "CONFIRMED" ? "check" : institutional.status === "PENDING" ? "pending" : "dash";
    const institutionalColor =
      institutional.status === "CONFIRMED"
        ? "bg-emerald-50 text-emerald-700"
        : institutional.status === "PENDING"
          ? "bg-amber-50 text-amber-700"
          : "bg-slate-100 text-slate-600";
    const institutionalAssignee = institutional.status === "CONFIRMED" ? (isHistorical ? "SIE" : "IIMP") : undefined;
    const baseValidations: AtomicValidation[] = isHistorical
      ? [
          cardLine("UserCheck", "Código", institutionalLabel, institutionalStatus, institutionalColor, institutionalAssignee),
          cardLine("CalendarDays", "Miembro desde", memberSinceDisplay, memberSinceLabel ? "check" : "dash", memberSinceLabel ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600", memberSinceSource, memberSinceTooltip),
          ...(isStudent ? [cardLine("GraduationCap", "Institución", "No registrada", "dash", "bg-slate-100 text-slate-600")] : []),
          cardLine("CreditCard", "Inscripción", inscriptionLabel, inscriptionStatus, inscriptionColor, inscriptionAmount),
        ]
      : [
          cardLine("UserCheck", "Código", institutionalLabel, institutionalStatus, institutionalColor, institutionalAssignee),
          cardLine("CalendarDays", "Miembro desde", memberSinceDisplay, memberSinceLabel ? "check" : "dash", memberSinceLabel ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600", memberSinceSource, memberSinceTooltip),
          ...(isStudent ? [cardLine("GraduationCap", "Institución", academicUniversity ?? "No registrada", academicUniversity ? "check" : "dash", academicUniversity ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600")] : []),
          cardLine("CreditCard", "Inscripción", inscriptionLabel, inscriptionStatus, inscriptionColor, inscriptionAmount),
        ];
    const extraValidations: AtomicValidation[] = [];
    if (hasMembershipQuotas && pendingQuota) {
      extraValidations.push(
        cardLine(
          "CreditCard",
          "Cuotas",
          pendingQuota.count === 0 ? "Sin pendientes" : `${pendingQuota.count} pendiente${pendingQuota.count === 1 ? "" : "s"}`,
          pendingQuota.count === 0 ? "check" : "pending",
          pendingQuota.count === 0 ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700",
          "SIE",
        ),
      );
    } else {
      extraValidations.push(cardLine("CreditCard", "Cuotas", "Sin información histórica", "dash", "bg-slate-100 text-slate-600"));
    }
    const validations: AtomicValidation[] = [...baseValidations, ...extraValidations];
    const latestUpdatedAt = [user.updatedAt, application?.updatedAt]
      .filter((value): value is string | Date => Boolean(value))
      .sort((left, right) => new Date(right).getTime() - new Date(left).getTime())[0];
    const subtitle = isHistorical
      ? `${documentTypeLabel(documentType)} ${documentNumber}`
      : `${documentTypeLabel(documentType)} ${code}`;
    return { id: user.id, trackingCode: code, topBorderColorClass: palette.border, hideContactDetails: true, identity: { title: fullName, subtitle, email: primaryContact?.email ?? user.email ?? null, phone: primaryContact?.phoneNumber ?? null, avatarUrl: user.affiliateAvatarUrl ?? user.image ?? null, fallbackInitials: initials, categoryBadge: isHistorical ? { label: "SIE · Histórico", colorClass: "bg-sky-50 text-sky-700" } : undefined }, primaryBadge, subStatus: isHistorical ? "Membresía histórica SIE" : accountStatusSubtitle(user.status), atomicValidations: validations, metadata: { priority: "low", lastUpdatedRelative: latestUpdatedAt ? `Actualizado: ${formatPeruDate(latestUpdatedAt)}` : "Actualizado: No registrado", showEvaluationContext: isHistorical ? false : shouldShowEvaluationContext(application?.status), assignedTo: { name: "IIMP", initial: "I" } }, allowedActions: ["view"], rawId: user.id, generalStatus: isHistorical ? "COMPLETED" : application?.status };
  }
}

function cardLine(icon: string, label: string, statusLabel: string, status: AtomicValidationStatus, statusColorClass: string, assignee?: string, tooltip?: string): AtomicValidation { return { icon, label, status, statusLabel, statusColorClass, ...(assignee ? { assignee: { name: assignee, timeRelative: "" } } : {}), ...(tooltip ? { tooltip } : {}) }; }

function accountStatusSubtitle(status: string | undefined): string {
  switch (status) {
    case "ACTIVE": return "Cuenta: activa";
    case "INACTIVE": return "Cuenta: inactiva";
    case "BLOCKED": return "Cuenta: suspendida";
    case "PENDING": return "Cuenta: pendiente";
    default: return "Cuenta: sin estado";
  }
}
