/** R34: preflight fail-closed + FASE 2 read-only expectation (no writes). */
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { PgLegacySource } from "../../modules/migration/engine/source";
import { classifyGroupForQuarantine } from "../../modules/migration/legacy/classification";
import { aggregateDocuments } from "../../modules/migration/legacy/transform";
import { isValidDocumentReference } from "../../modules/migration/legacy/transformations";
import { computeSnapshotFingerprint } from "../../modules/migration/engine/fingerprint";
import { S3ListInventory } from "../../modules/migration/engine/s3";

const FINGERPRINT_EXPECTED = "2454756c6ad4a4255de8a054c1382858b139a3d25625c288dfe70895e923139d";
const BUCKET = "afiliaciones-prod-docs-20261002163232814600000002";
const PREFIX = "afiliaciones/legacy/documents/";
const REGION = "us-east-2";
const PROFILE = "sara-aws-cli";

function urls() {
  const values = Object.fromEntries(
    readFileSync(".env", "utf8")
      .split(/\r?\n/)
      .filter((line) => line.includes("=") && !line.trimStart().startsWith("#"))
      .map((line) => {
        const at = line.indexOf("=");
        return [line.slice(0, at), line.slice(at + 1).replace(/^"|"$/g, "")];
      }),
  );
  const base = new URL(values.DATABASE_URL);
  const source = new URL(base);
  source.pathname = "/bdafiliacion";
  const target = new URL(base);
  target.pathname = "/bd_afiliaciones_migration_test";
  return { source: source.toString(), target: target.toString(), appDb: (base.pathname || "").replace(/^\//, "").split("?")[0] };
}

function clean(value: string | null | undefined): string | null {
  if (!value) return null;
  const t = String(value).trim();
  return t || null;
}

async function main() {
  const conn = urls();
  const source = new PgLegacySource(conn.source);
  await source.connect();

  const srcClient = new Client({ connectionString: conn.source });
  const tgtClient = new Client({ connectionString: conn.target });
  await srcClient.connect();
  await tgtClient.connect();

  // FASE 1 — nombres de BD
  const srcDb = (await srcClient.query("SELECT current_database() AS d")).rows[0].d;
  const tgtDb = (await tgtClient.query("SELECT current_database() AS d")).rows[0].d;
  const srcReadOnly = (await srcClient.query("SHOW default_transaction_read_only")).rows[0].default_transaction_read_only;

  // FASE 1 — fingerprint
  const fingerprintRows = await source.fetchSnapshotFingerprintRows();
  const fingerprint = computeSnapshotFingerprint(fingerprintRows);

  // FASE 1 — S3 inventory
  const s3 = new S3ListInventory(REGION, BUCKET, PREFIX, PROFILE);
  const s3Keys = await s3.basenames();

  // FASE 2 — source voucher references (all fichas)
  const distinctVouchers = (await srcClient.query(
    `SELECT DISTINCT trim(voucher) AS v FROM app_ficha WHERE voucher IS NOT NULL AND trim(voucher) <> ''`,
  )).rows.map((r) => r.v as string);

  const sourceRefs = distinctVouchers.length;
  const validRefs = new Set<string>();
  const invalidRefs = new Set<string>();
  for (const v of distinctVouchers) {
    const c = clean(v);
    if (!c) continue;
    if (isValidDocumentReference(c)) validRefs.add(c.toLowerCase());
    else invalidRefs.add(c.toLowerCase());
  }
  let s3Found = 0;
  let s3Missing = 0;
  for (const v of validRefs) {
    if (s3Keys.has(v.toLowerCase())) s3Found += 1;
    else s3Missing += 1;
  }

  // FASE 2 — document aggregation (replica exacta de la ruta de escritura)
  const storage = { baseUrl: "", prefix: PREFIX };
  let totalDocs = 0;
  let paymentVoucherPersisted = 0;
  let quarantinedGroups = 0;
  let quarantinedVouchers = new Set<string>();
  let dedupOtherType = 0;
  let migratableValidVouchers = new Set<string>();
  const persistedVoucherNames = new Set<string>();

  await source.forEachGroup(async (groups) => {
    for (const group of groups) {
      const groupVouchers = new Set<string>();
      for (const f of group) {
        const c = clean(f.voucher);
        if (c && isValidDocumentReference(c)) groupVouchers.add(c.toLowerCase());
      }

      if (classifyGroupForQuarantine(group) === "QUARANTINE") {
        quarantinedGroups += 1;
        for (const v of groupVouchers) quarantinedVouchers.add(v);
        continue;
      }

      const docs = aggregateDocuments(group, storage);
      totalDocs += docs.length;

      const persisted = new Map<string, string>();
      for (const d of docs) persisted.set(d.fileName.toLowerCase(), d.category);

      const groupPersistedVouchers = new Set<string>();
      for (const d of docs) {
        if (d.category === "PAYMENT_VOUCHER") {
          groupPersistedVouchers.add(d.fileName.toLowerCase());
          persistedVoucherNames.add(d.fileName.toLowerCase());
        }
      }
      paymentVoucherPersisted += groupPersistedVouchers.size;

      for (const v of groupVouchers) migratableValidVouchers.add(v);
      for (const v of groupVouchers) {
        if (!groupPersistedVouchers.has(v) && persisted.has(v)) dedupOtherType += 1;
      }
    }
  }, 250);

  const unaccounted = migratableValidVouchers.size - paymentVoucherPersisted - dedupOtherType;
  const allValidDistinct = validRefs.size;
  const quarantinedVoucherCount = quarantinedVouchers.size;

  console.log(
    JSON.stringify(
      {
        FASE1: {
          SOURCE_DATABASE: srcDb,
          TARGET_DATABASE: tgtDb,
          APP_DATABASE: conn.appDb,
          SOURCE_READ_ONLY: srcReadOnly,
          SOURCE_FINGERPRINT: fingerprint,
          SOURCE_FINGERPRINT_MATCH: fingerprint === FINGERPRINT_EXPECTED,
          S3_OBJECTS: s3Keys.size,
          S3_ACCESSIBLE: s3Keys.size > 0,
        },
        FASE2: {
          PAYMENT_VOUCHER_SOURCE_REFERENCES: sourceRefs,
          PAYMENT_VOUCHER_VALID_REFERENCES: allValidDistinct,
          PAYMENT_VOUCHER_INVALID: invalidRefs.size,
          PAYMENT_VOUCHER_S3_FOUND: s3Found,
          PAYMENT_VOUCHER_S3_MISSING: s3Missing,
          PAYMENT_VOUCHER_QUARANTINED: quarantinedVoucherCount,
          PAYMENT_VOUCHER_DEDUP_WITH_OTHER_DOCUMENT_TYPES: dedupOtherType,
          PAYMENT_VOUCHER_EXPECTED_TO_PERSIST: paymentVoucherPersisted,
          PAYMENT_VOUCHER_REFERENCES_UNACCOUNTED: unaccounted,
          DOCUMENTS_EXPECTED_AFTER_R34: totalDocs,
          QUARANTINED_GROUPS: quarantinedGroups,
        },
      },
      null,
      2,
    ),
  );

  await srcClient.end();
  await tgtClient.end();
  await source.close();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
