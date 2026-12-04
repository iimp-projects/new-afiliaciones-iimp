export const INSTITUTIONAL_PERSON_LINK_STATUSES = ["LINKED", "PENDING", "REVIEW_REQUIRED"] as const;
export type InstitutionalPersonLinkStatus = (typeof INSTITUTIONAL_PERSON_LINK_STATUSES)[number];

export type InstitutionalPersonLinkRecord = {
  id: number;
  personId: number;
  epeCod: string;
  linkedAt: Date;
  lastVerifiedAt: Date | null;
  source: string;
  linkedByUserId: number | null;
  createdAt: Date;
  updatedAt: Date;
};

export type InstitutionalPersonLinkStatusResult = {
  status: InstitutionalPersonLinkStatus;
  link: InstitutionalPersonLinkRecord | null;
  reviewRequired: boolean;
  reasons: string[];
  internalCode: string | null;
  institutionalCode: string | null;
};

export type InstitutionalPersonLinkOutcome =
  | { status: "LINKED"; link: InstitutionalPersonLinkRecord }
  | { status: "ALREADY_LINKED"; link: InstitutionalPersonLinkRecord };

export type InstitutionalPersonLinkErrorCode =
  | "PERSON_NOT_FOUND"
  | "SIE_PERSON_NOT_FOUND"
  | "IDENTITY_MISMATCH"
  | "PERSON_ALREADY_LINKED"
  | "SIE_IDENTITY_ALREADY_LINKED"
  | "AMBIGUOUS_IDENTITY"
  | "MANUAL_REVIEW_REQUIRED"
  | "INSTITUTIONAL_RESTRICTION"
  | "UNSUPPORTED_DOCUMENT"
  | "SIE_UNAVAILABLE"
  | "INVALID_RESPONSE"
  | "INVALID_REQUEST"
  | "FEATURE_DISABLED"
  | "CONFIGURATION_ERROR"
  | "RATE_LIMITED"
  | "FORBIDDEN";

export class InstitutionalPersonLinkError extends Error {
  public constructor(
    message: string,
    public readonly code: InstitutionalPersonLinkErrorCode,
  ) {
    super(message);
    this.name = "InstitutionalPersonLinkError";
  }
}

export type PersonIdentitySnapshot = {
  id: number;
  documentType: string;
  documentNumber: string;
  firstName: string;
  paternalLastName: string;
  maternalLastName: string | null;
  associateCode: string | null;
  sieRecords: Array<{
    externalCode: string;
    linkStatus: string;
    sourceType?: string | null;
    category?: { code?: string | null; mappedAffiliateType?: string | null } | null;
    updatedAt: Date;
  }>;
};

export type CreateInstitutionalPersonLinkOutcome =
  | { kind: "CREATED" | "ALREADY_LINKED"; link: InstitutionalPersonLinkRecord }
  | { kind: "PERSON_NOT_FOUND" | "PERSON_CHANGED" | "REVIEW_REQUIRED" }
  | { kind: "PERSON_ALREADY_LINKED" | "SIE_IDENTITY_ALREADY_LINKED"; link: InstitutionalPersonLinkRecord };
