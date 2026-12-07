import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import {
  applyImport,
  buildExportPackage,
  importPlanHash,
  packageChecksum,
  planImport,
  PACKAGE_VERSION,
  REQUIRED_SCHEMA_VERSION,
  signImportAuthorization,
  stableStringify,
  verifyImportAuthorization,
  verifyPackage,
  type ExportRecord,
  type ImportAuthorization,
  type ImportAuthorizationExpectation,
  type ImportPlan,
  type InstitutionalPackage,
} from "./institutional-code-portability";

function record(externalCode: string, overrides: Partial<Parameters<typeof buildExportPackage>[0]["records"][number]> = {}) {
  return {
    externalCode,
    sourceDocumentType: "1",
    documentNumber: "DOC-1",
    personId: 1,
    sourceType: "A",
    sourceDescription: "Activo",
    linkStatus: "LINKED",
    origin: "SIE_MIGRATED",
    provider: "SIE",
    incorporationKey: null,
    organizationCode: "001",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    lastSyncedAt: new Date("2026-01-02T00:00:00.000Z"),
    ...overrides,
  };
}

describe("institutional code portability package", () => {
  it("preserva ceros, separa especiales, documentos no soportados y ambigüedad", () => {
    const pkg = buildExportPackage({
      records: [
        record("00452"),
        record("99990004"),
        record("00110", { sourceDocumentType: "0", documentNumber: "X-1", personId: 2 }),
        record("00111", { documentNumber: "DUP", personId: 3 }),
      ],
      persons: [
        { id: 1, documentType: "DNI", documentNumber: "DOC-1" },
        { id: 2, documentType: "DNI", documentNumber: "X-1" },
        { id: 3, documentType: "DNI", documentNumber: "DUP" },
        { id: 4, documentType: "DNI", documentNumber: "DUP " },
      ],
    });

    expect(pkg.payload.records.map((item) => item.institutionalCode)).toEqual(["00452"]);
    expect(pkg.payload.records[0].institutionalCode).toBe("00452");
    expect(pkg.payload.exceptions.map((item) => item.reason).sort()).toEqual([
      "AMBIGUOUS_DOCUMENT",
      "SPECIAL_CODE",
      "UNSUPPORTED_DOCUMENT",
    ]);
    expect(pkg.manifest.maxCode).toBe("00452");
    expect(pkg.manifest.checksum).toBe(packageChecksum(pkg.payload));
    expect(JSON.stringify(pkg.payload.records)).not.toContain("personId");
  });

  it("verifica checksum y rechaza paquetes alterados o incompatibles", () => {
    const pkg = buildExportPackage({
      records: [record("00452")],
      persons: [{ id: 1, documentType: "DNI", documentNumber: "DOC-1" }],
    });
    expect(verifyPackage(JSON.parse(JSON.stringify(pkg)))).toBeTruthy();

    const tampered = JSON.parse(JSON.stringify(pkg)) as InstitutionalPackage;
    tampered.payload.records[0].institutionalCode = "99999";
    expect(() => verifyPackage(tampered)).toThrow(/Checksum/);

    const incompatible = JSON.parse(JSON.stringify(pkg)) as InstitutionalPackage;
    incompatible.payload.version = PACKAGE_VERSION + 1;
    incompatible.manifest.version = PACKAGE_VERSION + 1;
    expect(() => verifyPackage(incompatible)).toThrow(/Versión/);

    const schema = JSON.parse(JSON.stringify(pkg)) as InstitutionalPackage;
    schema.payload.requiredSchemaVersion = "old-schema";
    expect(() => verifyPackage(schema)).toThrow(/Esquema/);
    expect(REQUIRED_SCHEMA_VERSION).toContain("20261203170000");
  });

  it("produce un string canónico estable", () => {
    expect(stableStringify({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
  });

  it("reevalúa y repara un vínculo UNLINKED solo con documento único", async () => {
    const pkg = buildExportPackage({
      records: [record("00120", { documentNumber: "D20", personId: 1 })],
      persons: [{ id: 1, documentType: "DNI", documentNumber: "D20" }],
    });
    const targetRecord = {
      id: 9,
      externalCode: "00120",
      personId: null,
      linkStatus: "UNLINKED",
      sourceType: "A",
      categoryId: 1,
    };
    const targetDb = {
      person: {
        findMany: vi.fn().mockResolvedValue([{ id: 5, documentType: "DNI", documentNumber: "D20" }]),
      },
      siePersonLink: { findMany: vi.fn().mockResolvedValue([]) },
      membershipCategory: { findMany: vi.fn().mockResolvedValue([{ id: 1, code: "A" }]) },
      sieAssociateRecord: {
        findMany: vi.fn().mockResolvedValue([targetRecord]),
        groupBy: vi.fn().mockResolvedValue([]),
      },
    } as unknown as PrismaClient;

    const plan = await planImport(targetDb, pkg.payload);
    expect(plan.decisions[0]).toMatchObject({
      classification: "SAFE_REPAIR",
      safeToApply: true,
      personId: 5,
    });

    const tx = {
      sieAssociateRecord: {
        findUnique: vi.fn().mockResolvedValue(targetRecord),
        update: vi.fn().mockResolvedValue({ ...targetRecord, personId: 5, linkStatus: "LINKED" }),
      },
      auditLog: { create: vi.fn().mockResolvedValue({ id: 1 }) },
    };
    const applyDb = {
      membershipCategory: { findMany: vi.fn().mockResolvedValue([{ id: 1, code: "A" }]) },
      $transaction: vi.fn((callback: (client: typeof tx) => unknown) => callback(tx)),
    } as unknown as PrismaClient;

    const result = await applyImport(applyDb, plan, {
      packageId: pkg.manifest.packageId,
      checksum: pkg.manifest.checksum,
      environment: "TEST",
      actorUserId: 1,
      runId: "repair-test",
    });
    expect(result).toMatchObject({ attempted: 1, repaired: 1, failed: 0 });
    expect(tx.sieAssociateRecord.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ personId: 5, linkStatus: "LINKED" }) }),
    );
    expect(tx.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ action: "INSTITUTIONAL_CODE_IMPORT_LINK" }) }),
    );
  });

  it("registra fallo parcial y permite reanudar el registro fallido", async () => {
    const decisions = ["00130", "00131"].map((code) => ({
      classification: "MISSING_ASSOCIATE_RECORD" as const,
      code,
      personId: 5,
      existingRecordId: null,
      safeToApply: true,
      reason: "faltante",
      record: record(code, { personId: 5 }) as unknown as ExportRecord,
    }));
    const plan: ImportPlan = { decisions, counts: {}, applicable: 2, exceptions: 0, safeToApply: 2 };
    const category = { findMany: vi.fn().mockResolvedValue([{ id: 1, code: "A" }]) };
    const makeTx = (failCode: string | null) => ({
      sieAssociateRecord: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn(async ({ data }: { data: { externalCode: string } }) => {
          if (failCode && data.externalCode === failCode) throw new Error("forced partial failure");
          return { id: 10, externalCode: data.externalCode, personId: 5, linkStatus: "LINKED" };
        }),
      },
      auditLog: { create: vi.fn().mockResolvedValue({ id: 1 }) },
    });
    const first = await applyImport(
      {
        membershipCategory: category,
        $transaction: vi.fn((callback: (client: ReturnType<typeof makeTx>) => unknown) => callback(makeTx("00130"))),
      } as unknown as PrismaClient,
      plan,
      { packageId: "pkg", checksum: "sum", environment: "TEST", actorUserId: 1, runId: "fail" },
    );
    expect(first).toMatchObject({ attempted: 2, created: 1, failed: 1 });
    expect(first.errors[0].code).toBe("00130");

    const retryPlan: ImportPlan = {
      decisions: [decisions[0]],
      counts: {},
      applicable: 1,
      exceptions: 0,
      safeToApply: 1,
    };
    const second = await applyImport(
      {
        membershipCategory: category,
        $transaction: vi.fn((callback: (client: ReturnType<typeof makeTx>) => unknown) => callback(makeTx(null))),
      } as unknown as PrismaClient,
      retryPlan,
      { packageId: "pkg", checksum: "sum", environment: "TEST", actorUserId: 1, runId: "retry" },
    );
    expect(second).toMatchObject({ attempted: 1, created: 1, failed: 0 });
  });

  it("firma y verifica autorización QA vinculada a paquete, destino y plan", () => {
    const plan: ImportPlan = {
      decisions: [{
        classification: "MISSING_ASSOCIATE_RECORD",
        code: "00101",
        personId: 5,
        existingRecordId: null,
        safeToApply: true,
        reason: "test",
        record: record("00101", { personId: 5 }) as unknown as ExportRecord,
      }],
      counts: {},
      applicable: 1,
      exceptions: 0,
      safeToApply: 1,
    };
    const secret = "test-secret-with-at-least-32-characters-long";
    const now = new Date();
    const expectation: ImportAuthorizationExpectation = {
      environment: "qa",
      awsAccountId: "564914947461",
      instanceId: "i-095d15242588ec268",
      hostname: "127.0.0.1",
      database: "qa_afiliaciones",
      packageId: "pkg-1",
      payloadChecksum: "payload-sum",
      fileSha256: "file-sum",
      planHash: importPlanHash(plan),
      actorUserId: 7,
    };
    const unsigned = {
      version: 1 as const,
      authorizationId: "auth-1",
      environment: expectation.environment,
      awsAccountId: expectation.awsAccountId,
      instanceId: expectation.instanceId,
      hostname: expectation.hostname,
      database: expectation.database,
      packageId: expectation.packageId,
      payloadChecksum: expectation.payloadChecksum,
      fileSha256: expectation.fileSha256,
      planHash: expectation.planHash,
      previewRunId: "preview-1",
      actorUserId: expectation.actorUserId,
      approvedBy: "approver",
      approvedAt: new Date(now.getTime() - 60_000).toISOString(),
      expiresAt: new Date(now.getTime() + 60_000).toISOString(),
    };
    const auth: ImportAuthorization = { ...unsigned, signature: signImportAuthorization(unsigned, secret) };
    expect(verifyImportAuthorization(auth, expectation, secret, now).authorizationId).toBe("auth-1");

    expect(() => verifyImportAuthorization({ ...auth, payloadChecksum: "other" }, expectation, secret, now)).toThrow(/payload/);
    expect(() => verifyImportAuthorization({ ...auth, database: "other" }, expectation, secret, now)).toThrow(/base/);
    expect(() => verifyImportAuthorization({ ...auth, planHash: "other" }, expectation, secret, now)).toThrow(/PREVIEW/);
    expect(() => verifyImportAuthorization({ ...auth, signature: "bad" }, expectation, secret, now)).toThrow(/firma/);

    const expiredUnsigned = {
      ...unsigned,
      approvedAt: new Date(now.getTime() - 120_000).toISOString(),
      expiresAt: new Date(now.getTime() - 60_000).toISOString(),
    };
    const expired: ImportAuthorization = { ...expiredUnsigned, signature: signImportAuthorization(expiredUnsigned, secret) };
    expect(() => verifyImportAuthorization(expired, expectation, secret, now)).toThrow(/expirada/);
  });
});
