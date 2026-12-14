import type { QuotaAdminFilters, QuotaAssociateDetail, QuotaPaginated, QuotaAssociateRow } from "../Models/QuotaAdmin";
import type { IQuotaAdminRepository } from "../Repositories/Interfaces/IQuotaAdminRepository";

export function maskDocumentNumber(value: string | null): string | null {
  if (!value) return null;
  if (value.length <= 2) return "****";
  return `****${value.slice(-2)}`;
}

export class QuotaQueryService {
  constructor(private readonly repository: IQuotaAdminRepository) {}

  async listAssociates(filters: QuotaAdminFilters, canViewDocument: boolean): Promise<QuotaPaginated<QuotaAssociateRow>> {
    const page = await this.repository.listAssociates(filters);
    return { ...page, data: page.data.map((row) => ({ ...row, documentNumber: canViewDocument ? row.documentNumber : maskDocumentNumber(row.documentNumber) })) };
  }

  async getAssociateDetail(personId: number, canViewDocument: boolean, year?: number): Promise<QuotaAssociateDetail | null> {
    const detail = await this.repository.getAssociateDetail(personId, year);
    if (!detail) return null;
    if (canViewDocument) return detail;
    const billing = detail.registration?.payment?.billing;
    return {
      ...detail,
      identity: { ...detail.identity, documentNumber: maskDocumentNumber(detail.identity.documentNumber) },
      registration: detail.registration
        ? {
            ...detail.registration,
            payment: detail.registration.payment && billing
              ? { ...detail.registration.payment, billing: { ...billing, documentNumber: maskDocumentNumber(billing.documentNumber) } }
              : detail.registration.payment,
          }
        : detail.registration,
    };
  }
}
