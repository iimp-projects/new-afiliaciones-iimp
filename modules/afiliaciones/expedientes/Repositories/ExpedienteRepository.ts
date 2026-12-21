import { Prisma, ApplicationStatus, ValidationStatus, PaymentStatus, Gender, EndorsementStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getCountryCode } from "countries-list";
import { compareExpedientesByStatus } from "../Utils/expedienteOrder";

export interface ExpedienteFilters {
  page: number;
  pageSize: number;
  search?: string;
  status?: string;
  modality?: string;
  logisticValidation?: string;
  associateValidation?: string;
  comiteValidation?: string;
  legalValidation?: string;
  comunicacionesValidation?: string;
  paymentStatus?: string;
  assignedTo?: string;
  dateFrom?: string;
  dateTo?: string;
  orderBy?: string;
  gender?: string;
  countryId?: number;
  universityId?: number;
  company?: string;
  evaluatorId?: number;
  endorsementStatus?: string;
}

const LIST_INCLUDE = {
  person: true,
  payments: { orderBy: { createdAt: "desc" }, take: 1 },
  approvals: { include: { sponsorPerson: true } },
  observations: { where: { status: "PENDING" }, orderBy: { createdAt: "desc" } },
  documents: true,
  areaValidations: { include: { validatedBy: { include: { person: true } } } },
  history: { orderBy: { createdAt: "desc" }, take: 5 },
  validations: {
    include: { department: true, validatedBy: { include: { person: true } } },
    orderBy: { department: { displayOrder: "asc" } },
  },
} satisfies Prisma.MembershipApplicationInclude;

const EXPORT_INCLUDE = {
  ...LIST_INCLUDE,
  approvals: {
    include: {
      sponsorPerson: {
        include: {
          contacts: true,
          user: { select: { id: true, email: true, status: true } },
        },
      },
    },
    orderBy: { id: "asc" },
  },
} satisfies Prisma.MembershipApplicationInclude;

export class ExpedienteRepository {
  // ============================================================
  // RESOLVER CÓDIGO ISO DEL PAÍS (Ej. Perú -> PE)
  // ============================================================
  private resolveCountryCode(countryName: string): string | null {
    if (!countryName || countryName === "No registrado") return null;

    try {
      const normalizedName = countryName.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
      let code = getCountryCode(countryName);
      
      if (!code) code = getCountryCode(normalizedName);
      
      return code ? code.toUpperCase() : null;
    } catch (error) {
      console.error(`[COUNTRY] Error resolviendo "${countryName}":`, error);
      return null;
    }
  }

  // ============================================================
  // FILTROS COMPARTIDOS (listado y exportación)
  // ============================================================
  private buildWhere(filters: Omit<ExpedienteFilters, "page" | "pageSize">): Prisma.MembershipApplicationWhereInput {
    const {
      search, status, modality, dateFrom, dateTo,
      logisticValidation, associateValidation, comiteValidation,
      legalValidation, comunicacionesValidation, paymentStatus,
      gender, countryId, universityId, company, evaluatorId, endorsementStatus,
    } = filters;

    const where: Prisma.MembershipApplicationWhereInput = {
      deletedAt: null,
      status: { not: ApplicationStatus.DRAFT },
    };

    // --- BÚSQUEDA ---
    if (search) {
      where.OR = [
        { applicationCode: { contains: search, mode: "insensitive" } },
        { documentNumber: { contains: search, mode: "insensitive" } },
        {
          person: {
            OR: [
              { firstName: { contains: search, mode: "insensitive" } },
              { paternalLastName: { contains: search, mode: "insensitive" } },
              { maternalLastName: { contains: search, mode: "insensitive" } },
            ],
          },
        },
      ];
    }

    // --- ESTADO Y MODALIDAD ---
    if (status && status !== "Todos") {
      where.status = status as ApplicationStatus;
    }

    // 👇 AQUÍ ESTÁ LA CORRECCIÓN: Le pasamos directamente el valor que envía el frontend ("ACTIVE" o "STUDENT")
    if (modality && modality !== "Todos") {
      where.affiliateType = modality as "ACTIVE" | "STUDENT";
    }

    // --- FECHAS ---
    if (dateFrom || dateTo) {
      const createdAtFilter: Prisma.DateTimeFilter = {};
      if (dateFrom) createdAtFilter.gte = new Date(`${dateFrom}T00:00:00.000Z`);
      if (dateTo) createdAtFilter.lte = new Date(`${dateTo}T23:59:59.999Z`);
      where.createdAt = createdAtFilter;
    }

    // --- PAGOS ---
    if (paymentStatus && paymentStatus !== "Todos") {
      where.payments = { some: { status: paymentStatus as PaymentStatus } };
    }

    // --- DATOS DE LA PERSONA ---
    const personConditions: Prisma.PersonWhereInput = {};
    if (gender && gender !== "Todos") {
      personConditions.gender = gender as Gender;
    }
    if (countryId) {
      personConditions.addresses = { some: { countryId } };
    }
    if (universityId) {
      personConditions.academicInfos = { some: { universityId } };
    }
    if (Object.keys(personConditions).length > 0) {
      where.person = personConditions;
    }

    // --- VALIDACIONES POR ÁREA ---
    const areaConditions: Prisma.MembershipApplicationWhereInput[] = [];
    if (company && company !== "Todos") {
      areaConditions.push({
        OR: [
          { draftData: { path: ["employmentInformation", "companyName"], string_contains: company } },
          { person: { employmentInfos: { some: { company: { name: { contains: company, mode: "insensitive" } } } } } },
        ],
      });
    }
    if (logisticValidation && logisticValidation !== "Todos") areaConditions.push({ validations: { some: { department: { code: "LOGISTICA" }, status: logisticValidation as ValidationStatus } } });
    if (associateValidation && associateValidation !== "Todos") areaConditions.push({ validations: { some: { department: { code: "ASOCIADOS" }, status: associateValidation as ValidationStatus } } });
    if (comiteValidation && comiteValidation !== "Todos") areaConditions.push({ validations: { some: { department: { code: "COMITE" }, status: comiteValidation as ValidationStatus } } });
    if (legalValidation && legalValidation !== "Todos") areaConditions.push({ validations: { some: { department: { code: "LEGAL" }, status: legalValidation as ValidationStatus } } });
    if (comunicacionesValidation && comunicacionesValidation !== "Todos") areaConditions.push({ validations: { some: { department: { code: "COMUNICACIONES" }, status: comunicacionesValidation as ValidationStatus } } });

    if (evaluatorId) {
      areaConditions.push({
        OR: [
          { validations: { some: { validatedById: evaluatorId } } },
          { areaValidations: { some: { validatedById: evaluatorId } } },
        ],
      });
    }

    if (endorsementStatus && endorsementStatus !== "Todos") {
      areaConditions.push({ approvals: { some: { status: endorsementStatus as EndorsementStatus } } });
    }

    if (areaConditions.length > 0) where.AND = areaConditions;

    return where;
  }

  // ============================================================
  // PAGINACIÓN Y FILTROS
  // ============================================================
  async getCardById(id: number) {
    return prisma.membershipApplication.findUnique({
      where: { id },
      include: LIST_INCLUDE,
    });
  }

  async getPaginated(filters: ExpedienteFilters) {
    const { page, pageSize, orderBy } = filters;

    const skip = (page - 1) * pageSize;
    const where = this.buildWhere(filters);
    const direction: "asc" | "desc" = orderBy === "Más antiguos" ? "asc" : "desc";

    // El orden por prioridad de estado no se puede expresar en SQL (OrderBy de
    // enum es alfabético), así que se ordenan los identificadores en memoria y
    // luego se hidratan solo los de la página actual.
    const [total, orderRows] = await Promise.all([
      prisma.membershipApplication.count({ where }),
      prisma.membershipApplication.findMany({
        where,
        select: { id: true, status: true, createdAt: true },
      }),
    ]);

    const pageIds = orderRows
      .sort((left, right) => compareExpedientesByStatus(left, right, direction))
      .slice(skip, skip + pageSize)
      .map((row) => row.id);

    const records = pageIds.length
      ? await prisma.membershipApplication.findMany({
          where: { id: { in: pageIds } },
          include: LIST_INCLUDE,
        })
      : [];
    const byId = new Map(records.map((record) => [record.id, record]));
    const items = pageIds
      .map((id) => byId.get(id))
      .filter((record): record is NonNullable<typeof record> => Boolean(record));

    return {
      data: items,
      meta: { total, page, pageSize, totalPages: Math.ceil(total / pageSize) },
    };
  }

  // ============================================================
  // TODOS LOS REGISTROS FILTRADOS (para exportación)
  // ============================================================
  async getAllFiltered(filters: Omit<ExpedienteFilters, "page" | "pageSize">) {
    const { orderBy } = filters;
    const where = this.buildWhere(filters);
    const direction: "asc" | "desc" = orderBy === "Más antiguos" ? "asc" : "desc";

    const items = await prisma.membershipApplication.findMany({
      where,
      include: EXPORT_INCLUDE,
    });

    return items.sort((left, right) => compareExpedientesByStatus(left, right, direction));
  }

  // ============================================================
  // OBTENER EXPEDIENTE POR ID Y RESOLVER DATOS GEOGRÁFICOS
  // ============================================================
  async getById(id: number) {
    const expediente = await prisma.membershipApplication.findUnique({
      where: { id },
      include: {
        person: {
          include: {
            academicInfos: { include: { university: true } },
            employmentInfos: true,
            contacts: { orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }] },
            addresses: { orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }], include: { country: true, district: { include: { province: { include: { department: true } } } } } },
            nationality: true,
            user: { select: { id: true, email: true, image: true, status: true, role: { select: { slug: true, name: true } } } },
          },
        },
        payments: { orderBy: { createdAt: "desc" } },
        approvals: { include: { sponsorPerson: { include: { user: true, contacts: true } } } },
        observations: { orderBy: { createdAt: "desc" } },
        documents: true,
        documentPrevalidations: { orderBy: { createdAt: "desc" }, take: 20 },
        areaValidations: { include: { validatedBy: { include: { person: true } } } },
        history: { orderBy: { createdAt: "desc" } },
        validations: {
          include: {
            department: true,
            validatedBy: { include: { person: true } },
            history: {
              include: {
                user: {
                  select: {
                    id: true,
                    name: true,
                    person: { select: { firstName: true, paternalLastName: true, maternalLastName: true } },
                  },
                },
              },
              orderBy: { createdAt: "asc" },
            },
          },
          orderBy: { department: { displayOrder: "asc" } },
        },
      },
    });

    if (!expediente) return null;

    if (expediente.draftData) {
      const draft = expediente.draftData as any;
      const personal = draft.personalInformation;

      if (personal) {
        // --- PAÍS ---
        if (personal.countryId) {
          const country = await prisma.country.findUnique({ where: { id: Number(personal.countryId) } });
          const countryName = country?.name || "No registrado";
          personal.resolvedCountry = countryName;
          personal.resolvedCountryCode = this.resolveCountryCode(countryName);
        } else {
          personal.resolvedCountry = "No registrado";
          personal.resolvedCountryCode = null;
        }

        // --- DEPARTAMENTO ---
        if (personal.departmentId) {
          const dept = await prisma.department.findUnique({ where: { id: Number(personal.departmentId) } });
          personal.resolvedDepartment = dept?.name || null;
        }

        // --- PROVINCIA ---
        if (personal.provinceId) {
          const prov = await prisma.province.findUnique({ where: { id: Number(personal.provinceId) } });
          personal.resolvedProvince = prov?.name || null;
        }

        // --- DISTRITO ---
        if (personal.districtId) {
          const dist = await prisma.district.findUnique({ where: { id: Number(personal.districtId) } });
          personal.resolvedDistrict = dist?.name || null;
        }
      }
      expediente.draftData = draft;
    }

    const prevalidationRows = Array.isArray(expediente.documentPrevalidations)
      ? expediente.documentPrevalidations
      : [];
    const prevalidationIds = prevalidationRows.map((item) => item.id);
    const audits = prevalidationIds.length > 0
      ? await prisma.auditLog.findMany({
          where: {
            entity: "DocumentPrevalidation",
            action: "DOCUMENT_PREVALIDATION_REVALIDATED",
            entityId: { in: prevalidationIds },
          },
          orderBy: { createdAt: "desc" },
          select: { entityId: true, userId: true, createdAt: true, newValues: true },
        })
      : [];
    const latestByPrevalidation = new Map<string, (typeof audits)[number]>();
    for (const audit of audits) {
      if (audit.entityId && !latestByPrevalidation.has(audit.entityId)) {
        latestByPrevalidation.set(audit.entityId, audit);
      }
    }

    return {
      ...expediente,
      documentPrevalidations: prevalidationRows.map((item) => {
        const audit = latestByPrevalidation.get(item.id);
        const newValues = audit?.newValues && typeof audit.newValues === "object" && !Array.isArray(audit.newValues)
          ? audit.newValues as Record<string, unknown>
          : null;
        return {
          ...item,
          revalidationAudit: audit
            ? {
                executedByUserId: audit.userId,
                executedAt: audit.createdAt.toISOString(),
                trigger: typeof newValues?.trigger === "string" ? newValues.trigger : null,
              }
            : null,
        };
      }),
    };
  }
}