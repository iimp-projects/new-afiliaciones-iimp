"use server";
/* eslint-disable @typescript-eslint/no-explicit-any -- legacy action contract is consumed by the shared drawer. */

import { QuotaConcept } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { contextService } from "@/modules/auth/context/service";
import { resolveAffiliatePhoto } from "@/modules/shared/Services/AffiliatePhotoResolver";
import { S3StorageService } from "@/modules/shared/Services/S3StorageService";
import {
  buildHistoricalWhere,
  buildV2Where,
  compareByFirstQuotaDate,
  dedupeByPersonId,
  paginateAssociateEntries,
  resolveFirstQuotaDate,
  resolveInstitutionalCode,
} from "../Services/asociadosQuery";
import { resolveAssociateAdvancedFilters } from "../Services/asociadosDirectoryFilters";

interface FetchAsociadosParams {
  page?: number;
  pageSize?: number;
  search?: string;
  membershipType?: string;
  sort?: string;
  gender?: string;
  country?: string;
  university?: string;
  company?: string;
  status?: string;
  from?: string;
  to?: string;
  inactivos?: string;
  pendiente?: string;
  finDesde?: string;
  finHasta?: string;
}

function toPlain<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (typeof value === "bigint") return Number(value) as T;
  if (Array.isArray(value)) return value.map((item) => toPlain(item)) as T;
  if (typeof value === "object") {
    const candidate = value as unknown as { toNumber?: unknown; toFixed?: unknown; getTime?: unknown };
    if (typeof candidate.toNumber === "function" && typeof candidate.toFixed === "function") return Number(value) as T;
    if (value instanceof Date) return value;
    const plain: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) plain[key] = toPlain(item);
    return plain as T;
  }
  return value;
}

export type AssociateSource = "POSTULACION" | "SIE_HISTORICAL";

export type UnlinkedInstitutionalCode = {
  externalCode: string;
  sourceType: string;
  sourceDescription: string | null;
  sourceDocumentType: string | null;
};

/**
 * Códigos institucionales sin persona vinculada (excepciones de identidad).
 * Solo lectura, para consulta administrativa; no asigna identidades.
 */
export async function fetchUnlinkedInstitutionalCodesAction(): Promise<UnlinkedInstitutionalCode[]> {
  await contextService.requirePermission("read", "associates");
  const records = await prisma.sieAssociateRecord.findMany({
    where: { provider: "SIE", personId: null },
    select: { externalCode: true, sourceType: true, sourceDescription: true, sourceDocumentType: true },
    orderBy: { externalCode: "asc" },
  });
  return records;
}

async function resolveUserAvatar(image: string | null | undefined): Promise<string | null> {
  if (!image) return null;
  try {
    return await new S3StorageService().getPresignedAvatarUrl(image);
  } catch {
    return null;
  }
}

function roleForHistorical(affiliateType: string | null | undefined) {
  return affiliateType === "STUDENT"
    ? { slug: "ASOCIADO_ESTUDIANTE", name: "Asociado Estudiante" }
    : { slug: "ASOCIADO_ACTIVO", name: "Asociado Activo" };
}

export async function fetchAsociadosAction(params: FetchAsociadosParams) {
  try {
    await contextService.requirePermission("read", "associates");

    const { page = 1, pageSize = 8, search, membershipType, sort = "desc" } = params;
    const orderByConfig = sort === "desc" ? ({ updatedAt: "desc" } as const) : ({ updatedAt: "asc" } as const);
    const advanced = await resolveAssociateAdvancedFilters(params);

    const v2Where = buildV2Where(search, membershipType, advanced);
    const histWhere = buildHistoricalWhere(search, membershipType, advanced);

    const [v2Total, v2Light, histLight] = await Promise.all([
      prisma.membershipApplication.count({ where: v2Where }),
      prisma.membershipApplication.findMany({ where: v2Where, select: { id: true, personId: true, updatedAt: true }, orderBy: orderByConfig }),
      prisma.sieAssociateRecord.findMany({
        where: histWhere,
        select: { id: true, personId: true, updatedAt: true },
        orderBy: orderByConfig,
      }),
    ]);
    // Un solo registro institucional por persona (el mas reciente): evita
    // tarjetas repetidas si un historico tiene mas de un codigo vinculado.
    const uniqueHistorical = dedupeByPersonId(histLight);
    const histTotal = uniqueHistorical.length;

    // Fecha de la primera cuota de membresia por persona para ordenar el
    // directorio desde la mas reciente.
    const personIds = Array.from(new Set([
      ...v2Light.map((item) => item.personId),
      ...uniqueHistorical.map((item) => item.personId),
    ].filter((id): id is number => typeof id === "number")));
    const quotaGroups = personIds.length > 0
      ? await prisma.associateQuota.groupBy({
          by: ["personId"],
          where: { personId: { in: personIds }, concept: QuotaConcept.CUOTA },
          _min: { periodStart: true, paidAt: true, year: true },
        })
      : [];
    const firstQuotaDateByPerson = new Map<number, Date>();
    for (const group of quotaGroups) {
      if (group.personId == null) continue;
      const date = resolveFirstQuotaDate(group._min);
      if (date) firstQuotaDateByPerson.set(group.personId, date);
    }

    const direction = sort === "desc" ? "desc" : "asc";
    const merged = [
      ...v2Light.map((item) => ({ source: "POSTULACION" as const, id: item.id, personId: item.personId, updatedAt: item.updatedAt })),
      ...uniqueHistorical.map((item) => ({ source: "SIE_HISTORICAL" as const, id: item.id, personId: item.personId, updatedAt: item.updatedAt })),
    ].map((entry) => ({
      ...entry,
      firstQuotaDate: entry.personId != null ? firstQuotaDateByPerson.get(entry.personId) ?? null : null,
    }));
    merged.sort((left, right) => compareByFirstQuotaDate(left, right, direction));

    const pagination = paginateAssociateEntries(merged, page, pageSize);
    const pageEntries = pagination.entries;
    const v2Ids = pageEntries.filter((entry) => entry.source === "POSTULACION").map((entry) => entry.id);
    const histIds = pageEntries.filter((entry) => entry.source === "SIE_HISTORICAL").map((entry) => entry.id);

    const [v2Rows, histRows] = await Promise.all([
      v2Ids.length
        ? prisma.membershipApplication.findMany({
            where: { id: { in: v2Ids } },
            include: {
              payments: { orderBy: { createdAt: "desc" }, include: { billing: { include: { country: true, invoice: true } } } },
              associateIntegration: true,
              person: {
                include: {
                  nationality: true,
                  addresses: { include: { country: true, district: { include: { province: { include: { department: true } } } } } },
                  contacts: { orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }] },
                  academicInfos: { include: { specialty: true, university: true, degree: true } },
                  employmentInfos: { orderBy: { updatedAt: "desc" }, include: { company: true, position: true } },
                  professionalExperiences: { orderBy: [{ isCurrent: "desc" }, { updatedAt: "desc" }], include: { company: true, position: true } },
                  sieAssociateRecords: { where: { linkStatus: "LINKED" }, include: { category: true } },
                  quotas: {
                    select: {
                      concept: true,
                      quotaNumber: true,
                      year: true,
                      periodStart: true,
                      periodEnd: true,
                      paidAt: true,
                      amount: true,
                      currency: true,
                      accountingStatus: true,
                      isPresentInLastSuccessfulSync: true,
                      lastSeenAt: true,
                    },
                  },
                  applications: {
                    where: { deletedAt: null },
                    orderBy: { updatedAt: "desc" },
                    include: {
                      history: { orderBy: { createdAt: "desc" } },
                      documents: { orderBy: { updatedAt: "desc" } },
                      payments: { orderBy: { createdAt: "desc" }, include: { billing: { include: { country: true, invoice: true } } } },
                    },
                  },
                  user: { include: { role: true } },
                },
              },
            },
          })
        : [],
      histIds.length
        ? prisma.sieAssociateRecord.findMany({
            where: { id: { in: histIds } },
            include: {
              person: {
                include: {
                  nationality: true,
                  addresses: { include: { country: true, district: { include: { province: { include: { department: true } } } } } },
                  contacts: { orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }] },
                  academicInfos: { include: { specialty: true, university: true, degree: true } },
                  employmentInfos: { orderBy: { updatedAt: "desc" }, include: { company: true, position: true } },
                  professionalExperiences: { orderBy: [{ isCurrent: "desc" }, { updatedAt: "desc" }], include: { company: true, position: true } },
                  sieAssociateRecords: { where: { linkStatus: "LINKED" }, include: { category: true }, orderBy: { externalCode: "asc" } },
                  quotas: {
                    select: {
                      concept: true,
                      quotaNumber: true,
                      year: true,
                      periodStart: true,
                      periodEnd: true,
                      paidAt: true,
                      amount: true,
                      currency: true,
                      accountingStatus: true,
                      isPresentInLastSuccessfulSync: true,
                      lastSeenAt: true,
                    },
                  },
                  user: { include: { role: true } },
                },
              },
              category: true,
            },
          })
        : [],
    ]);

    const v2Mapped = await Promise.all(
      v2Rows.map(async (application) => {
        const { person, ...applicationData } = application;
        const safeApplicationData = {
          ...applicationData,
          payments: applicationData.payments.map((payment) => {
            const { gatewayPayload, ...safePayment } = payment;
            void gatewayPayload;
            return { ...safePayment, totalAmount: Number(payment.totalAmount) };
          }),
        };
        return {
          id: application.id,
          source: "POSTULACION" as const,
          status: person?.user?.status ?? "ACTIVE",
          email: person?.user?.email ?? application.email,
          image: person?.user?.image ?? null,
          role: person?.user?.role ?? { slug: application.affiliateType === "STUDENT" ? "ASOCIADO_ESTUDIANTE" : "ASOCIADO_ACTIVO", name: application.affiliateType === "STUDENT" ? "Asociado Estudiante" : "Asociado Activo" },
          membershipCategory: { code: application.affiliateType === "STUDENT" ? "E" : "A", name: application.affiliateType === "STUDENT" ? "Estudiante" : "Activo" },
          createdAt: person?.user?.createdAt ?? application.createdAt,
          updatedAt: application.updatedAt,
          lastLoginAt: person?.user?.lastLoginAt ?? null,
          systemUser: null,
          person: person ? { ...person, applications: [safeApplicationData] } : null,
          institutionalCode: person ? resolveInstitutionalCode(person) : null,
          affiliateAvatarUrl: (await resolveUserAvatar(person?.user?.image)) ?? (await resolveAffiliatePhoto(person?.applications ?? [])),
          sieCode: null,
          sieSourceType: null,
          sieSourceDescription: null,
        };
      })
    );

    const histMapped = await Promise.all(histRows
      .filter((record) => record.person !== null)
      .map(async (record) => {
        const person = record.person!;
        const affiliateType = record.category?.mappedAffiliateType ?? null;
        return {
          id: person.id,
          source: "SIE_HISTORICAL" as const,
          status: "COMPLETED",
          email: person.user?.email ?? null,
          image: person.user?.image ?? null,
          role: person.user?.role ?? roleForHistorical(affiliateType),
          membershipCategory: record.category ? { code: record.category.code, name: record.category.name } : null,
          createdAt: person.createdAt,
          updatedAt: record.updatedAt,
          lastLoginAt: person.user?.lastLoginAt ?? null,
          systemUser: null,
          person: { ...person, applications: [] },
          institutionalCode: record.externalCode,
          affiliateAvatarUrl: await resolveUserAvatar(person.user?.image),
          sieCode: record.externalCode,
          sieSourceType: record.sourceType,
          sieSourceDescription: record.sourceDescription,
        };
      }));

    const data = [...v2Mapped, ...histMapped].sort((left, right) =>
      compareByFirstQuotaDate(
        { firstQuotaDate: left.person?.id != null ? firstQuotaDateByPerson.get(left.person.id) ?? null : null, updatedAt: new Date(left.updatedAt) },
        { firstQuotaDate: right.person?.id != null ? firstQuotaDateByPerson.get(right.person.id) ?? null : null, updatedAt: new Date(right.updatedAt) },
        direction,
      ),
    );

    return {
      success: true,
      data: toPlain(data),
      total: v2Total + histTotal,
      page: pagination.page,
      pageSize: pagination.pageSize,
    };
  } catch (error: any) {
    console.error("[Fetch Asociados Error]:", error);
    return { success: false, message: "Error al obtener la lista de asociados.", data: [], total: 0 };
  }
}
