import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    membershipApplication: { findUnique: vi.fn() },
    person: { findUnique: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
    sieAssociateRecord: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
    associateQuota: { updateMany: vi.fn() },
    membershipCategory: { findUnique: vi.fn() },
    auditLog: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));

import { linkSieInstitutionalIdentityFromApplication } from "../Services/SieInstitutionalIdentityLinkService";

function tx() {
  return {
    sieAssociateRecord: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({ id: 200, externalCode: "12639" }), update: vi.fn() },
    person: { updateMany: vi.fn() },
    associateQuota: { updateMany: vi.fn() },
    auditLog: { create: vi.fn() },
    $queryRaw: vi.fn().mockResolvedValue([{ max_code: 12638 }]),
  };
}

describe("SieInstitutionalIdentityLinkService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.ASSOCIATE_INTERNAL_CODE_GENERATION_ENABLED;
    mocks.prisma.membershipApplication.findUnique.mockResolvedValue({ personId: 13693, documentType: "DNI", documentNumber: "99000005", affiliateType: "ACTIVE" });
    mocks.prisma.person.findUnique.mockResolvedValue({ associateCode: null });
    mocks.prisma.person.findFirst.mockResolvedValue(null);
    mocks.prisma.membershipCategory.findUnique.mockResolvedValue({ id: 1, name: "Activo" });
    mocks.prisma.auditLog.create.mockResolvedValue({});
    mocks.prisma.sieAssociateRecord.findFirst.mockResolvedValue(null);
    mocks.prisma.sieAssociateRecord.findMany.mockResolvedValue([]);
  });

  it("genera un código local libre cuando el código SIE ya pertenece a otra persona", async () => {
    const transaction = tx();
    mocks.prisma.$transaction.mockImplementation(async (callback: (client: typeof transaction) => unknown) => callback(transaction));
    mocks.prisma.sieAssociateRecord.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 12341, personId: 10309, documentNumber: "73535590" });

    const result = await linkSieInstitutionalIdentityFromApplication({ applicationId: 5434, externalAssociateCode: 12630 });

    expect(result).toEqual({ linked: true, reason: "LOCAL_CODE_GENERATED" });
    expect(transaction.$queryRaw).toHaveBeenCalledOnce();
    expect(transaction.sieAssociateRecord.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        provider: "AFILIACIONES",
        externalCode: "12639",
        origin: "AFILIACIONES_GENERATED",
        incorporationKey: "APPLICATION:5434",
        personId: 13693,
        linkStatus: "LINKED",
      }),
    }));
    expect(transaction.person.updateMany).toHaveBeenCalledWith({ where: { id: 13693, associateCode: null }, data: { associateCode: "12639" } });
    expect(transaction.associateQuota.updateMany).toHaveBeenCalledWith({ where: { personId: 13693, institutionalCode: null }, data: { institutionalCode: "12639" } });
    expect(transaction.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: "SIE_IDENTITY_LINK_LOCAL_CODE_ASSIGNED" }),
    }));
    expect(mocks.prisma.sieAssociateRecord.update).not.toHaveBeenCalled();
  });

  it("genera un código local nuevo cuando el código SIE todavía no existe en la base local", async () => {
    const transaction = tx();
    mocks.prisma.$transaction.mockImplementation(async (callback: (client: typeof transaction) => unknown) => callback(transaction));
    mocks.prisma.sieAssociateRecord.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);

    const result = await linkSieInstitutionalIdentityFromApplication({ applicationId: 5434, externalAssociateCode: 12631 });

    expect(result).toEqual({ linked: true, reason: "LOCAL_CODE_GENERATED" });
    expect(transaction.sieAssociateRecord.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ provider: "AFILIACIONES", externalCode: "12639", origin: "AFILIACIONES_GENERATED" }),
    }));
  });

  it("reutiliza el código local migrado de la persona y no genera uno nuevo", async () => {
    mocks.prisma.sieAssociateRecord.findUnique.mockResolvedValueOnce(null);
    mocks.prisma.sieAssociateRecord.findMany.mockResolvedValueOnce([
      { externalCode: "08898", linkStatus: "LINKED", sourceType: "A", vigente: true, category: { code: "A", mappedAffiliateType: "ACTIVE" } },
    ]);
    mocks.prisma.person.updateMany.mockResolvedValue({ count: 1 });
    mocks.prisma.associateQuota.updateMany.mockResolvedValue({ count: 0 });

    const result = await linkSieInstitutionalIdentityFromApplication({ applicationId: 11, externalAssociateCode: 12631 });

    expect(result).toEqual({ linked: true, reason: "EXISTING_LOCAL_CODE" });
    expect(mocks.prisma.person.updateMany).toHaveBeenCalledWith({ where: { id: 13693, associateCode: null }, data: { associateCode: "08898" } });
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("es idempotente si la aplicación ya recibió un código local", async () => {
    mocks.prisma.sieAssociateRecord.findUnique.mockResolvedValueOnce({ id: 200, externalCode: "12639", personId: 13693, linkStatus: "LINKED" });
    mocks.prisma.person.updateMany.mockResolvedValue({ count: 0 });
    mocks.prisma.associateQuota.updateMany.mockResolvedValue({ count: 0 });

    const result = await linkSieInstitutionalIdentityFromApplication({ applicationId: 5434, externalAssociateCode: 12630 });

    expect(result).toEqual({ linked: true, reason: "ALREADY_LINKED" });
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("vincula el registro local existente cuando coincide con el documento", async () => {
    const transaction = tx();
    mocks.prisma.sieAssociateRecord.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 12350, personId: null, documentNumber: "99000005" });
    mocks.prisma.$transaction.mockImplementation(async (callback: (client: typeof transaction) => unknown) => callback(transaction));

    const result = await linkSieInstitutionalIdentityFromApplication({ applicationId: 5434, externalAssociateCode: 12640 });

    expect(result).toEqual({ linked: true, reason: "LINKED_EXISTING" });
    expect(transaction.sieAssociateRecord.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 12350 },
      data: expect.objectContaining({ personId: 13693, linkStatus: "LINKED", documentNumber: "99000005" }),
    }));
    expect(transaction.sieAssociateRecord.create).not.toHaveBeenCalled();
  });
});
