export type CasePriority = "low" | "medium" | "high" | "critical";

export const COMPLETED_APPLICATION_STATUS = "COMPLETED" as const;

export function canManagePortalAccess(generalStatus?: string): boolean {
  return generalStatus === COMPLETED_APPLICATION_STATUS;
}

/** Evaluation context only applies while the affiliation case is still open. */
export function shouldShowEvaluationContext(generalStatus?: string): boolean {
  return generalStatus !== COMPLETED_APPLICATION_STATUS;
}

// Se integran los nuevos estados del backend conservando la compatibilidad gráfica
export type AtomicValidationStatus =
  | "PENDING"
  | "UNDER_EVALUATION"
  | "OBSERVED"
  | "RESOLVED"
  | "APPROVED"
  | "REJECTED"
  | "check"
  | "pending"
  | "error"
  | "dash"
  | "review";

export type PrimaryBadgeIcon =
  | "person"
  | "graduation"
  | "check"
  | "clock"
  | "error"
  | "dash"
  | "review"
  | "alert";

export interface WorkflowStep {
  id: string;
  label: string;
  state: "pending" | "current" | "completed" | "blocked" | "skipped";
}

export interface WorkflowData {
  currentStepIndex: number;
  steps: WorkflowStep[];
}

export interface AtomicValidation {
  icon: string;
  label: string;
  status: AtomicValidationStatus;
  statusLabel: string;
  statusColorClass: string;
  tooltip?: string;
  assignee?: {
    name: string;
    timeRelative: string;
  };
}

export interface SmartCaseCardData {
  id: string | number;
  trackingCode: string;
  topBorderColorClass?: string;
  /** Hides contact lines only in compact directory cards; contact data remains available to consumers. */
  hideContactDetails?: boolean;
  rowLayout?: "default" | "expediente";
  subStatus?: string;
  identity: {
    title: string;
    subtitle: string;
    avatarUrl: string | null;
    fallbackInitials: string;
    email?: string | null;
    phone?: string | null;
    categoryBadge?: {
      label: string;
      colorClass: string;
    };
  };
  primaryBadge?: {
    label: string;
    icon: PrimaryBadgeIcon;
    colorClass: string;
  };
  workflow?: WorkflowData;
  atomicValidations?: AtomicValidation[];
  metadata: {
   priority: CasePriority;
    lastUpdatedRelative: string;
    isAlreadyEvaluatedByMe?: boolean; 
    /** Explicitly controls evaluation context in the detail drawer for this card. */
    showEvaluationContext?: boolean;
    reviewerArea?: string;       
    assignedTo?: {
      name: string;
      initial: string;
    };
  };
  allowedActions: string[];
  rawId?: number;
  generalStatus?: string;
  operationalAlerts?: { total: number; critical: number; warning: number; highestSeverity: "CRITICAL" | "WARNING" | null };
}

export interface SmartCaseCardProps {
  data: SmartCaseCardData;
  onClick?: () => void;
  onEdit?: () => void;
  editLabel?: string;
  onGenerateCode?: () => void;
  onManageAccess?: () => void;
  onViewCarnet?: () => void;
  onManualPayment?: () => void;
  onViewAvales?: () => void;
  onCreateQuota?: () => void;
  onNotifyCommittee?: () => void;
  onSendPaymentMethods?: () => void;
  onSendNiubizPayment?: () => void;
  canManageNotifications?: boolean;
  isComiteReady?: boolean;
}
