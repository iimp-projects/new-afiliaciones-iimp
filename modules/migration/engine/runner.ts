/**
 * Orquestador de la migración: precheck (source + target) → dry-run/execute → postcheck.
 *
 * No contiene reglas de transformación; delega en los módulos puros. En modo
 * "execute" delega la escritura en un TargetWriter idempotente (sin TRUNCATE).
 */

import { PrismaClient } from "@prisma/client";
import type { MigrationConfig } from "./config";
import { KNOWN_BASELINE } from "./baseline";
import { PgLegacySource } from "./source";
import { S3ListInventory, type S3Inventory } from "./s3";
import { runPrecheck, type PrecheckReport } from "./precheck";
import { validateTarget } from "./target";
import { PrismaCatalogResolver, type LegacyGeography } from "./catalog";
import { transformGroup } from "../legacy/transform";
import { classifyGroupForQuarantine, classifyIdentityGroup } from "../legacy/classification";
import { buildDocumentReferences } from "../legacy/transformations";
import { assertFullyAccounted, summarize, type EntityReconciliation } from "./reconciliation";
import { assertAuthExclusion, analyzeLegacyUsers, buildAuthInventory, computeUserCollisions, inventoryTargetAuth, reportNonTestUsers, type NonTestUserRecord } from "./users";
import { computeSnapshotFingerprint, FINGERPRINT_ALGORITHM } from "./fingerprint";
import type { TargetWriter } from "./writer";
import type { LegacyFicha } from "../legacy/types";
import type { TransformedFicha } from "../legacy/transform";

export interface IdentityQuarantineMetrics {
  identityGroupsTotal: number;
  identitySafeGroups: number;
  identityQuarantinedGroups: number;
  strongIdentityConflict: number;
  ambiguousIdentity: number;
  quarantineSourceRows: number;
  migratableCanonicalApplications: number;
  quarantinedCanonicalApplications: number;
  quarantinedDocumentReferences: number;
  quarantinedPayments: number;
  quarantinedEndorsements: number;
}

export interface DryRunMetrics {
  sourceTotal: number;
  canonicalApplications: number;
  valid: number;
  validSkipped: number;
  manualReview: number;
  failed: number;
  unaccounted: number;
  catalogUnmapped: number;
  statusConflicts: number;
  duplicatesResolved: number;
}

export interface PlannedCounts {
  persons: number;
  applications: number;
  contacts: number;
  addresses: number;
  academics: number;
  employments: number;
  approvals: number;
  documents: number;
  validations: number;
  payments: number;
  billings: number;
}

export interface MigrationReport {
  mode: MigrationConfig["mode"];
  precheck: PrecheckReport;
  fichas: ReturnType<typeof summarize>;
  documents: PrecheckReport["documentReconciliation"];
  dryRun: DryRunMetrics | null;
  planned: PlannedCounts;
  nonTestUsers: NonTestUserRecord[];
  identity: IdentityQuarantineMetrics;
  collisions: { protectedPersonKeys: number; skippedSponsors: number };
  snapshot: { rows: number; fingerprint: string; algorithm: string };
}

async function openSource(config: MigrationConfig): Promise<PgLegacySource> {
  const source = new PgLegacySource(config.sourceDatabaseUrl);
  await source.connect();
  return source;
}

async function loadS3(config: MigrationConfig): Promise<S3Inventory | null> {
  if (!config.s3Bucket) return null;
  if (!config.awsRegion) return null;
  return new S3ListInventory(config.awsRegion, config.s3Bucket, config.s3Prefix, config.awsProfile);
}

/** Cuenta valores de catálogo legacy que no resuelven a un id del target. */
function countUnmappedCatalogs(ficha: LegacyFicha, resolver: PrismaCatalogResolver): number {
  let unmapped = 0;
  if (ficha.pais && resolver.resolveCountry(ficha.pais) === null) unmapped += 1;
  if (ficha.depa && resolver.resolveDepartment(ficha.pais, ficha.depa) === null) unmapped += 1;
  if (ficha.prov && resolver.resolveProvince(ficha.pais, ficha.depa, ficha.prov) === null) unmapped += 1;
  if (ficha.dist && resolver.resolveDistrict(ficha.pais, ficha.depa, ficha.prov, ficha.dist) === null) unmapped += 1;
  const uniText = ficha.nomuni ? String(ficha.nomuni).trim() : null;
  if (uniText && resolver.resolveUniversity(uniText) === null) unmapped += 1;
  const specialtyName = (ficha.modalidad ?? "") === "E" ? ficha.espe2 : ficha.espe;
  if (specialtyName && resolver.resolveSpecialty(specialtyName) === null) unmapped += 1;
  if (ficha.empresa && resolver.resolveCompany(String(ficha.empresa).trim()) === null) unmapped += 1;
  return unmapped;
}

export async function runMigration(config: MigrationConfig, writer?: TargetWriter): Promise<MigrationReport> {
  const source = await openSource(config);
  const s3 = await loadS3(config);
  const s3Keys = s3 ? await s3.basenames() : new Set<string>();
  const s3TotalBytes = s3 ? await s3.totalBytes() : 0;

  // R22.8 — Fingerprint determinista del snapshot SOURCE (congelado antes de migrar).
  const fingerprintRows = await (source as PgLegacySource).fetchSnapshotFingerprintRows();
  const snapshotFingerprint = computeSnapshotFingerprint(fingerprintRows);

  const prisma = new PrismaClient({ datasources: { db: { url: config.targetDatabaseUrl } } });
  try {
    const target = await validateTarget(prisma, config.targetDatabaseUrl);

    // Inventario y exclusión de usuarios/roles (CAMBIO 4). READ-ONLY.
    const targetAuth = await inventoryTargetAuth(prisma);
    const legacyAuth = await analyzeLegacyUsers(source);
    const authCollisions = await computeUserCollisions(legacyAuth.emails, legacyAuth.documentNumbers, prisma);
    const auth = await buildAuthInventory(targetAuth, legacyAuth, authCollisions);
    assertAuthExclusion(auth);
    const nonTestUsers = await reportNonTestUsers(prisma, legacyAuth.emails, legacyAuth.documentNumbers);

    const precheck = await runPrecheck(source, s3Keys, s3TotalBytes, KNOWN_BASELINE, target, auth);

    if (precheck.baselineDrift) {
      throw new Error(
        `BASELINE_DRIFT=YES — el source difiere del baseline: ${JSON.stringify(precheck.drift)}. Revisar antes de continuar.`,
      );
    }
    if (!target.ok) {
      throw new Error(
        `PRECHECK_FAIL — target inválido: schemaCompatible=${target.schemaCompatible} catálogos faltantes=${JSON.stringify(
          target.requiredCatalogs.filter((c) => !c.present).map((c) => c.catalog),
        )}`,
      );
    }

    if (config.mode === "precheck") {
      return { mode: config.mode, precheck, fichas: summarize(emptyReconciliation()), documents: precheck.documentReconciliation, dryRun: null, planned: emptyPlanned(), nonTestUsers, identity: emptyIdentity(), collisions: { protectedPersonKeys: 0, skippedSponsors: 0 }, snapshot: { rows: fingerprintRows.length, fingerprint: snapshotFingerprint, algorithm: FINGERPRINT_ALGORITHM } };
    }

    const geography: LegacyGeography = await (source as PgLegacySource).fetchGeography();
    const catalog = await PrismaCatalogResolver.build(prisma, geography);

    const reconciliation: EntityReconciliation = {
      sourceTotal: 0,
      migrated: 0,
      alreadyPresent: 0,
      validSkipped: 0,
      manualReview: 0,
      failed: 0,
    };

    let catalogUnmapped = 0;
    let duplicatesResolved = 0;
    const statusConflicts = 0;
    const identity = emptyIdentity();
    const planned: PlannedCounts = { persons: 0, applications: 0, contacts: 0, addresses: 0, academics: 0, employments: 0, approvals: 0, documents: 0, validations: 0, payments: 0, billings: 0 };
    const requiredDepartmentsCount = await prisma.membershipDepartment.count({ where: { isRequired: true } });
    const personKeys = new Set<string>();
    const snapshotsByPerson = new Map<string, TransformedFicha[]>();

    // R35 — Collision skip: personas del target que NO provienen de una
    // migración legacy (sin aplicación LEGACY-* y sin ser aval de una) se
    // protegen de sobrescritura. Sus natural keys se omiten (manual review).
    const protectedPersonKeys = new Set<string>();
    const preExistingPersons = await prisma.person.findMany({
      where: {
        applications: { none: { trackingCode: { startsWith: "LEGACY-" } } },
        endorsementsGiven: { none: { application: { trackingCode: { startsWith: "LEGACY-" } } } },
      },
      select: { documentType: true, documentNumber: true },
    });
    for (const p of preExistingPersons) protectedPersonKeys.add(`${p.documentType}:${p.documentNumber}`);
    let collisionSkippedSponsors = 0;

    await (source as PgLegacySource).forEachGroup(async (groups) => {
      for (const group of groups) {
        identity.identityGroupsTotal += 1;

        // R22.1 — Identity quarantine: grupos no resueltos NO se transforman.
        if (classifyGroupForQuarantine(group) === "QUARANTINE") {
          identity.identityQuarantinedGroups += 1;
          identity.quarantineSourceRows += group.length;
          const idClass = classifyIdentityGroup(group);
          if (idClass === "STRONG_IDENTITY_CONFLICT") identity.strongIdentityConflict += 1;
          else if (idClass === "AMBIGUOUS_IDENTITY") identity.ambiguousIdentity += 1;
          const canonical = group[group.length - 1];
          identity.quarantinedDocumentReferences += buildDocumentReferences(canonical).length;
          if (canonical.montot && Number(canonical.montot) > 0) identity.quarantinedPayments += 1;
          if ((canonical.dniaval1 && String(canonical.dniaval1).trim()) || (canonical.dniaval2 && String(canonical.dniaval2).trim())) identity.quarantinedEndorsements += 1;
          continue;
        }

        identity.identitySafeGroups += 1;
        reconciliation.sourceTotal += 1;

        const canonical = group[group.length - 1];
        catalogUnmapped += countUnmappedCatalogs(canonical, catalog);
        if (group.length > 1) duplicatesResolved += group.length - 1;

        const transformed = transformGroup(group, catalog, {
          baseUrl: config.s3BaseUrl,
          prefix: config.s3Prefix,
        });
        if (!transformed) {
          reconciliation.validSkipped += 1;
          continue;
        }

        const personKey = `${transformed.person.documentType}:${transformed.person.documentNumber}`;

        if (protectedPersonKeys.has(personKey)) {
          reconciliation.manualReview += 1;
          continue;
        }

        if (transformed.endorsements.length > 0 && protectedPersonKeys.size > 0) {
          const filtered = transformed.endorsements.filter((e) => !protectedPersonKeys.has(`DNI:${e.sponsorDocumentNumber}`));
          if (filtered.length !== transformed.endorsements.length) {
            collisionSkippedSponsors += transformed.endorsements.length - filtered.length;
            transformed.endorsements = filtered;
          }
        }

        if (config.mode === "execute" && writer) {
          const snapshots = snapshotsByPerson.get(personKey) ?? [];
          snapshots.push(transformed);
          snapshotsByPerson.set(personKey, snapshots);
        } else {
          reconciliation.migrated += 1;
          personKeys.add(personKey);
          planned.applications += 1;
          planned.contacts += transformed.contacts.length;
          planned.addresses += transformed.address ? 1 : 0;
          if (transformed.academic.degreeTitle || transformed.academic.universityId || transformed.academic.specialtyId || transformed.academic.professionalAssociation || transformed.academic.licenseNumber) planned.academics += 1;
          if (transformed.employment) planned.employments += 1;
          planned.approvals += transformed.endorsements.length;
          planned.documents += transformed.documents.length;
          planned.validations += requiredDepartmentsCount;
          if (transformed.payment) { planned.payments += 1; if (transformed.payment.billing) planned.billings += 1; }
        }
      }
    }, config.batchSize);

    // Person-owned collections are written only after every application for
    // that natural person is known. This prevents ACTIVE/STUDENT iteration
    // order from deciding current state.
    if (config.mode === "execute" && writer) {
      const orderedPersonKeys = [...snapshotsByPerson.keys()].sort();
      const allSnapshotsInOrder: TransformedFicha[] = [];
      for (const personKey of orderedPersonKeys) {
        const sorted = [...snapshotsByPerson.get(personKey)!].sort((a, b) => a.application.trackingCode.localeCompare(b.application.trackingCode));
        allSnapshotsInOrder.push(...sorted);
      }
      await writer.preCreateSponsors(allSnapshotsInOrder);

      await runWithConcurrency(orderedPersonKeys, config.concurrency, async (personKey) => {
        const snapshots = snapshotsByPerson.get(personKey)!;
        try {
          await writer.writePersonSnapshots(snapshots);
          reconciliation.migrated += snapshots.length;
        } catch {
          reconciliation.failed += snapshots.length;
        }
      });
    }

    identity.migratableCanonicalApplications = identity.identitySafeGroups;
    identity.quarantinedCanonicalApplications = identity.identityQuarantinedGroups;
    planned.persons = personKeys.size;

    assertFullyAccounted(reconciliation, "expedientes");
    const summary = summarize(reconciliation);

    return {
      mode: config.mode,
      precheck,
      fichas: summary,
      documents: precheck.documentReconciliation,
      dryRun: {
        sourceTotal: precheck.sourceCounts.appFicha,
        canonicalApplications: precheck.sourceCounts.distinctFichaKeys,
        valid: summary.migrated,
        validSkipped: summary.validSkipped,
        manualReview: summary.manualReview,
        failed: summary.failed,
        unaccounted: summary.unaccounted,
        catalogUnmapped,
        statusConflicts,
        duplicatesResolved,
      },
      planned,
      nonTestUsers,
      identity,
      collisions: { protectedPersonKeys: protectedPersonKeys.size, skippedSponsors: collisionSkippedSponsors },
      snapshot: { rows: fingerprintRows.length, fingerprint: snapshotFingerprint, algorithm: FINGERPRINT_ALGORITHM },
    };
  } finally {
    await source.close().catch(() => undefined);
    await prisma.$disconnect().catch(() => undefined);
  }
}

function emptyReconciliation(): EntityReconciliation {
  return { sourceTotal: 0, migrated: 0, alreadyPresent: 0, validSkipped: 0, manualReview: 0, failed: 0 };
}

async function runWithConcurrency<T>(items: T[], concurrency: number, worker: (item: T) => Promise<void>): Promise<void> {
  let index = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      const i = index;
      index += 1;
      await worker(items[i]);
    }
  });
  await Promise.all(runners);
}

function emptyIdentity(): IdentityQuarantineMetrics {
  return {
    identityGroupsTotal: 0,
    identitySafeGroups: 0,
    identityQuarantinedGroups: 0,
    strongIdentityConflict: 0,
    ambiguousIdentity: 0,
    quarantineSourceRows: 0,
    migratableCanonicalApplications: 0,
    quarantinedCanonicalApplications: 0,
    quarantinedDocumentReferences: 0,
    quarantinedPayments: 0,
    quarantinedEndorsements: 0,
  };
}

function emptyPlanned(): PlannedCounts {
  return { persons: 0, applications: 0, contacts: 0, addresses: 0, academics: 0, employments: 0, approvals: 0, documents: 0, validations: 0, payments: 0, billings: 0 };
}
