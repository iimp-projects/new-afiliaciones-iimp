/** R31.1: read-only reconciliation and Person-current-state simulation. */
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { PgLegacySource } from "../../modules/migration/engine/source";
import { PrismaCatalogResolver } from "../../modules/migration/engine/catalog";
import { computeSnapshotFingerprint } from "../../modules/migration/engine/fingerprint";
import { classifyGroupForQuarantine } from "../../modules/migration/legacy/classification";
import { transformGroup, type TransformedFicha } from "../../modules/migration/legacy/transform";
import { selectCurrentPersonSnapshot } from "../../modules/migration/engine/currentState";

function urls() {
  const values = Object.fromEntries(readFileSync(".env", "utf8").split(/\r?\n/)
    .filter((line) => line.includes("=") && !line.trimStart().startsWith("#"))
    .map((line) => { const at = line.indexOf("="); return [line.slice(0, at), line.slice(at + 1).replace(/^"|"$/g, "")]; }));
  const base = new URL(values.DATABASE_URL);
  const source = new URL(base); source.pathname = "/bdafiliacion";
  const target = new URL(base); target.pathname = "/bd_afiliaciones_migration_test";
  return { source: source.toString(), target: target.toString() };
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value as object).sort().map((key) => `${JSON.stringify(key)}:${stable((value as Record<string, unknown>)[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

async function main() {
  const connection = urls();
  const source = new PgLegacySource(connection.source);
  const target = new PrismaClient({ datasources: { db: { url: connection.target } } });
  await source.connect();
  try {
    const [fingerprintRows, geography, requiredDepartments] = await Promise.all([
      source.fetchSnapshotFingerprintRows(), source.fetchGeography(), target.membershipDepartment.count({ where: { isRequired: true } }),
    ]);
    const resolver = await PrismaCatalogResolver.build(target, geography);
    const byPerson = new Map<string, TransformedFicha[]>();
    let quarantined = 0;
    await source.forEachGroup(async (groups) => {
      for (const group of groups) {
        if (classifyGroupForQuarantine(group) === "QUARANTINE") { quarantined += 1; continue; }
        const transformed = transformGroup(group, resolver, { baseUrl: "", prefix: "afiliaciones/legacy/documents/" });
        if (!transformed) continue;
        const key = `${transformed.person.documentType}:${transformed.person.documentNumber}`;
        const entries = byPerson.get(key) ?? [];
        entries.push(transformed); byPerson.set(key, entries);
      }
    }, 250);

    const multimodal = [...byPerson.values()].filter((items) => items.length === 2 && new Set(items.map((item) => item.application.affiliateType)).size === 2);
    const trackingCodes = multimodal.flatMap((items) => items.map((item) => item.application.trackingCode));
    const targetDrafts = await target.membershipApplication.findMany({ where: { trackingCode: { in: trackingCodes } }, select: { trackingCode: true, draftData: true } });
    const draftByTracking = new Map(targetDrafts.map((item) => [item.trackingCode, item.draftData]));
    let draftMismatches = 0;
    for (const snapshot of multimodal.flat()) if (stable(snapshot.draftData) !== stable(draftByTracking.get(snapshot.application.trackingCode))) draftMismatches += 1;

    const totals = { persons: byPerson.size, applications: 0, contacts: 0, addresses: 0, academics: 0, employments: 0, approvals: 0, documents: 0, validations: 0, payments: 0, billings: 0 };
    const applicantKeys = new Set(byPerson.keys());
    const sponsorKeys = new Set<string>();
    for (const snapshots of byPerson.values()) {
      const current = selectCurrentPersonSnapshot(snapshots);
      totals.contacts += current.contacts.length;
      totals.addresses += current.address ? 1 : 0;
      totals.academics += current.academic.degreeTitle || current.academic.universityId || current.academic.specialtyId || current.academic.professionalAssociation || current.academic.licenseNumber ? 1 : 0;
      totals.employments += current.employment ? 1 : 0;
      for (const snapshot of snapshots) {
        totals.applications += 1; totals.approvals += snapshot.endorsements.length; totals.documents += snapshot.documents.length;
        totals.validations += requiredDepartments; if (snapshot.payment) { totals.payments += 1; if (snapshot.payment.billing) totals.billings += 1; }
        for (const endorsement of snapshot.endorsements) sponsorKeys.add(`DNI:${endorsement.sponsorDocumentNumber}`);
      }
    }
    const sponsorOnly = [...sponsorKeys].filter((key) => !applicantKeys.has(key)).length;
    totals.persons += sponsorOnly;
    console.log(JSON.stringify({
      sourceFingerprint: computeSnapshotFingerprint(fingerprintRows), sourceRows: fingerprintRows.length,
      multimodalPersons: multimodal.length, multimodalApplications: trackingCodes.length, draftMismatches,
      quarantined, sponsorOnly, simulated: totals,
    }));
  } finally {
    await source.close(); await target.$disconnect();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
