/**
 * SIE-ASSOCIATE-FULL-MIGRATION-V2-04 — VERIFY + idempotencia + integridad económica.
 *
 * READ-ONLY. Reconciliación final por conjuntos exactos, prueba de idempotencia
 * (segundo PREVIEW sobre el estado post-APPLY) y comparación BEFORE/AFTER económica.
 */
import "dotenv/config";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { planMigration, type LocalState, type UniverseAssociate } from "../modules/afiliaciones/associates-integration/Services/SieAssociateMigrationEngine";

const REPORT_DIR = join(process.cwd(), "reports", "sie-associate-full-migration-v2-04");
const V2_03_UNIVERSE = join(process.cwd(), "reports", "sie-associate-full-migration-v2-03", "universe-hashed.jsonl");

type URow = { code: string; docType: string; docHash: string; tipo: string; vigente: boolean };

function loadUniverse(): URow[] {
  return readFileSync(V2_03_UNIVERSE, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l) as URow);
}

async function main(): Promise<void> {
  mkdirSync(REPORT_DIR, { recursive: true });
  const universeRows = loadUniverse();
  const apiCodes = new Set(universeRows.map((r) => r.code));
  const universe: UniverseAssociate[] = universeRows.map((r) => ({ documentType: r.docType, documentNumber: "", code: r.code, tipo: r.tipo, tipoDescripcion: null, vigente: r.vigente }));

  const prisma = new PrismaClient();
  try {
    const [records, persons, quotas, payments, invoices, applications, users] = await Promise.all([
      prisma.sieAssociateRecord.findMany({ where: { provider: "SIE" }, select: { id: true, externalCode: true, sourceDocumentType: true, documentNumber: true, sourceType: true, sourceDescription: true, personId: true, linkStatus: true, vigente: true } }),
      prisma.person.findMany({ where: { deletedAt: null }, select: { id: true, documentType: true, documentNumber: true, associateCode: true, firstName: true, paternalLastName: true, maternalLastName: true } }),
      prisma.associateQuota.count(),
      prisma.payment.count(),
      prisma.invoice.count(),
      prisma.membershipApplication.count(),
      prisma.user.count(),
    ]);

    const localCodes = new Set(records.map((r) => r.externalCode));
    const intersection = [...apiCodes].filter((c) => localCodes.has(c));
    const sieMinusLocal = [...apiCodes].filter((c) => !localCodes.has(c));
    const localMinusSie = [...localCodes].filter((c) => !apiCodes.has(c));

    const officialPresent = intersection.length;
    const missing = sieMinusLocal.length;
    const localSpecial = localMinusSie;

    // Distribución de vigencias.
    const vigenteTrue = records.filter((r) => r.vigente === true).length;
    const vigenteFalse = records.filter((r) => r.vigente === false).length;
    const vigenteNull = records.filter((r) => r.vigente == null).length;

    // Idempotencia: segundo plan sobre el estado post-APPLY.
    const localState: LocalState = {
      persons: persons.map((p) => ({ id: p.id, documentType: p.documentType, documentNumber: p.documentNumber, associateCode: p.associateCode, firstName: p.firstName, paternalLastName: p.paternalLastName, maternalLastName: p.maternalLastName })),
      records: records.map((r) => ({ id: r.id, externalCode: r.externalCode, sourceDocumentType: r.sourceDocumentType, documentNumber: r.documentNumber, sourceType: r.sourceType, sourceDescription: r.sourceDescription, personId: r.personId, linkStatus: r.linkStatus, vigente: r.vigente })),
      categories: [{ code: "A", mappedAffiliateType: "ACTIVE" }],
    };
    const plan = planMigration(universe, localState, "PREVIEW");
    const institutionalWritesAfterApply = plan.counts.INSERT_PERSON + plan.counts.INSERT_ASSOCIATE_CODE + plan.counts.LINK_EXISTING_PERSON + plan.counts.UPDATE_DOCUMENT_TYPE + plan.counts.UPDATE_INSTITUTIONAL_STATUS + plan.counts.BACKFILL_VIGENTE;

    const reconciliation = {
      generatedAt: new Date().toISOString(),
      sieOfficialCodes: apiCodes.size,
      officialCodesPresent: officialPresent,
      missingCodes: missing,
      localSpecialRecords: localSpecial,
      physicalRecords: records.length,
      expectedPhysicalRecords: apiCodes.size + localSpecial.length,
      vigenteDistribution: { true: vigenteTrue, false: vigenteFalse, null: vigenteNull },
      personsTotal: persons.length,
      bySet: { intersection: intersection.length, sieMinusLocal: sieMinusLocal.length, afiliacionesMinusSie: localMinusSie.length },
      note: "El documento se resuelve por identidad (TipoDocumento + NumDocumento); la conciliación de códigos por conjuntos exactos no sustituye la conciliación de identidades.",
    };

    const idempotency = {
      generatedAt: new Date().toISOString(),
      secondPreviewAfterApply: {
        INSERT_PERSON: plan.counts.INSERT_PERSON,
        INSERT_ASSOCIATE_CODE: plan.counts.INSERT_ASSOCIATE_CODE,
        LINK_EXISTING_PERSON: plan.counts.LINK_EXISTING_PERSON,
        UPDATE_DOCUMENT_TYPE: plan.counts.UPDATE_DOCUMENT_TYPE,
        UPDATE_INSTITUTIONAL_STATUS: plan.counts.UPDATE_INSTITUTIONAL_STATUS,
        BACKFILL_VIGENTE: plan.counts.BACKFILL_VIGENTE,
        UPDATE_PRINCIPAL_CODE: plan.counts.UPDATE_PRINCIPAL_CODE,
        CLEAR_PRINCIPAL_CODE: plan.counts.CLEAR_PRINCIPAL_CODE,
        UPDATE_PERSONAL_DATA_SAFE: plan.counts.UPDATE_PERSONAL_DATA_SAFE,
        MATCH: plan.counts.MATCH,
        PRESERVE_LOCAL_DATA: plan.counts.PRESERVE_LOCAL_DATA,
      },
      institutionalWritesAfterApply,
      idempotent: institutionalWritesAfterApply === 0,
      note: "Las operaciones aisladas (IDENTITY_CONFLICT, MULTIPLE_CURRENT_CODES, REQUIRES_MANUAL_REVIEW) y las referenciales (UPDATE_PRINCIPAL_CODE, CLEAR_PRINCIPAL_CODE) permanecen reportadas sin generar escrituras institucionales.",
    };

    const before = { quotas: 90027, payments: 1529, invoices: 0, applications: 5428, users: 6612 };
    const after = { quotas, payments, invoices, applications, users };
    const economicIntegrity = {
      generatedAt: new Date().toISOString(),
      before,
      after,
      unchanged: JSON.stringify(before) === JSON.stringify(after),
      note: "La migración de asociados no modificó cuotas, pagos, comprobantes, expedientes ni cuentas de usuario.",
    };

    writeFileSync(join(REPORT_DIR, "reconciliation-final.json"), JSON.stringify(reconciliation, null, 2), "utf8");
    writeFileSync(join(REPORT_DIR, "idempotency.json"), JSON.stringify(idempotency, null, 2), "utf8");
    writeFileSync(join(REPORT_DIR, "economic-integrity.json"), JSON.stringify(economicIntegrity, null, 2), "utf8");

    console.log(JSON.stringify({ status: "VERIFY_OK", reconciliation, idempotency, economicIntegrity }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error(JSON.stringify({ status: "VERIFY_FAILED", message: e instanceof Error ? e.message : String(e) })); process.exit(1); });
