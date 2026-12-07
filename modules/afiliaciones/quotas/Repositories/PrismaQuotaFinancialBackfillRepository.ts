import { Prisma, SieLinkStatus, type DocumentType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { FinancialBackfillCandidate } from "../Models/QuotaFinancialBackfill";

export type FinancialBackfillRunUpdate = {
  status?: string;
  checkpoint?: Prisma.InputJsonValue | null;
  processedCodes?: number;
  quotasFound?: number;
  quotasMatched?: number;
  quotasEnriched?: number;
  quotasInserted?: number;
  quotasAmbiguous?: number;
  quotasMissingInTarget?: number;
  quotasMissingInSource?: number;
  issues?: Prisma.InputJsonValue | null;
  summary?: Prisma.InputJsonValue | null;
  finishedAt?: Date | null;
};

export class PrismaQuotaFinancialBackfillRepository {
  public constructor(private readonly db = prisma) {}

  public async listCandidates(input: { limit: number; offset: number; socCods?: readonly string[]; codes?: readonly string[] }): Promise<{ candidates: FinancialBackfillCandidate[]; skipped: Array<{ code: string; reason: string }> }> {
    if (input.socCods && input.socCods.length > 0) {
      const candidates: FinancialBackfillCandidate[] = [];
      const skipped: Array<{ code: string; reason: string }> = [];
      for (const code of input.socCods) {
        const candidate = await this.findCandidateByCode(code);
        if (candidate) candidates.push(candidate);
        else skipped.push({ code, reason: "NO_PERSON_OR_DOCUMENT" });
      }
      return { candidates: candidates.slice(input.offset, input.offset + input.limit), skipped };
    }

    if (input.codes && input.codes.length > 0) {
      const candidates: FinancialBackfillCandidate[] = [];
      const skipped: Array<{ code: string; reason: string }> = [];
      const seen = new Set<string>();
      for (const rawCode of input.codes) {
        const code = typeof rawCode === "string" ? rawCode.trim() : "";
        if (!code || seen.has(code)) continue;
        seen.add(code);
        const candidate = await this.findCandidateByCode(code);
        if (candidate) candidates.push(candidate);
        else skipped.push({ code, reason: "NO_PERSON_OR_DOCUMENT" });
      }
      return { candidates: candidates.slice(input.offset, input.offset + input.limit), skipped };
    }

    // Universo por código desde el padrón institucional: incluye códigos
    // vinculados que todavía no tienen ninguna cuota local. Los códigos sin
    // persona o sin documento quedan fuera del backfill (se reportan aparte).
    const records = await this.db.sieAssociateRecord.findMany({
      where: { personId: { not: null }, linkStatus: SieLinkStatus.LINKED },
      select: {
        externalCode: true,
        personId: true,
        person: { select: { documentType: true, documentNumber: true } },
      },
      orderBy: { externalCode: "asc" },
    });
    const map = new Map<string, FinancialBackfillCandidate>();
    for (const record of records) {
      const code = typeof record.externalCode === "string" ? record.externalCode.trim() : "";
      if (!code || record.personId == null || !record.person) continue;
      if (map.has(code)) continue;
      map.set(code, {
        code,
        personId: record.personId,
        documentType: record.person.documentType as DocumentType,
        documentNumber: record.person.documentNumber,
      });
    }
    const all = [...map.values()];
    return { candidates: all.slice(input.offset, input.offset + input.limit), skipped: [] };
  }

  public async createRun(input: { mode: string; totalCodes: number; requestedByUserId?: number | null; correlationId?: string | null; checkpoint?: Prisma.InputJsonValue | null }): Promise<{ id: number }> {
    return this.db.quotaFinancialBackfillRun.create({
      data: {
        mode: input.mode,
        status: "RUNNING",
        totalCodes: input.totalCodes,
        requestedByUserId: input.requestedByUserId ?? null,
        correlationId: input.correlationId ?? null,
        checkpoint: input.checkpoint ?? undefined,
      },
      select: { id: true },
    });
  }

  public async updateRun(id: number, data: FinancialBackfillRunUpdate): Promise<void> {
    await this.db.quotaFinancialBackfillRun.update({
      where: { id },
      data: {
        status: data.status,
        checkpoint: data.checkpoint === null ? Prisma.DbNull : data.checkpoint,
        processedCodes: data.processedCodes,
        quotasFound: data.quotasFound,
        quotasMatched: data.quotasMatched,
        quotasEnriched: data.quotasEnriched,
        quotasInserted: data.quotasInserted,
        quotasAmbiguous: data.quotasAmbiguous,
        quotasMissingInTarget: data.quotasMissingInTarget,
        quotasMissingInSource: data.quotasMissingInSource,
        issues: data.issues === null ? Prisma.DbNull : data.issues,
        summary: data.summary === null ? Prisma.DbNull : data.summary,
        finishedAt: data.finishedAt,
      },
    });
  }

  public async findRun(id: number) {
    return this.db.quotaFinancialBackfillRun.findUnique({ where: { id } });
  }

  public async listRuns(page: number, pageSize: number) {
    const [runs, total] = await Promise.all([
      this.db.quotaFinancialBackfillRun.findMany({ orderBy: { id: "desc" }, skip: (page - 1) * pageSize, take: pageSize }),
      this.db.quotaFinancialBackfillRun.count(),
    ]);
    return { runs, total };
  }

  private async findCandidateByCode(code: string): Promise<FinancialBackfillCandidate | null> {
    const local = await this.db.associateQuota.findFirst({
      where: { OR: [{ socCod: code }, { institutionalCode: code }] },
      select: {
        institutionalCode: true,
        socCod: true,
        personId: true,
        person: { select: { documentType: true, documentNumber: true } },
      },
      orderBy: { id: "asc" },
    });
    if (local?.personId != null && local.person) {
      return {
        code,
        personId: local.personId,
        documentType: local.person.documentType,
        documentNumber: local.person.documentNumber,
      };
    }
    const record = await this.db.sieAssociateRecord.findFirst({
      where: { externalCode: code, personId: { not: null } },
      select: {
        personId: true,
        person: { select: { documentType: true, documentNumber: true } },
      },
    });
    if (record?.personId != null && record.person) {
      return {
        code,
        personId: record.personId,
        documentType: record.person.documentType,
        documentNumber: record.person.documentNumber,
      };
    }
    return null;
  }
}
