/**
 * SIE-ASSOCIATE-FULL-MIGRATION-V2-05 — PREVIEW QA (conjuntos exactos de códigos).
 *
 * Compara el universo SIE (12.320 códigos) contra el padrón QA (códigos extraídos
 * en modo READ-ONLY) para generar el manifiesto QA de inserciones y excepciones.
 * READ-ONLY; no escribe en QA.
 */
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const REPORT_DIR = join(process.cwd(), "reports", "sie-associate-full-migration-v2-05");
const V2_03_UNIVERSE = join(process.cwd(), "reports", "sie-associate-full-migration-v2-03", "universe-hashed.jsonl");
const QA_CODES_FILE = "C:\\Users\\maxic\\AppData\\Local\\Temp\\opencode\\qa_codes.txt";

type URow = { code: string; docType: string; docHash: string; tipo: string; vigente: boolean };

function main(): void {
  mkdirSync(REPORT_DIR, { recursive: true });
  const universe = readFileSync(V2_03_UNIVERSE, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l) as URow);
  const sieCodes = new Set(universe.map((r) => r.code));
  const sieByCode = new Map(universe.map((r) => [r.code, r]));

  const qaCodes = new Set(readFileSync(QA_CODES_FILE, "utf8").split(/\r?\n/).map((l) => l.trim()).filter(Boolean));

  const missing = [...sieCodes].filter((c) => !qaCodes.has(c)).sort();
  const extra = [...qaCodes].filter((c) => !sieCodes.has(c)).sort();
  const intersection = [...sieCodes].filter((c) => qaCodes.has(c));

  const missingByDocType: Record<string, number> = {};
  for (const c of missing) {
    const r = sieByCode.get(c)!;
    missingByDocType[r.docType] = (missingByDocType[r.docType] ?? 0) + 1;
  }

  const qaBaseline = {
    generatedAt: new Date().toISOString(),
    environment: "QA (afiliaciones-qa-ec2 i-095d15242588ec268)",
    database: "afiliaciones (postgres:16)",
    migrationVigenteApplied: false,
    sieRecords: 11831,
    uniqueCodes: 11831,
    uniquePersonsLinked: 11239,
    personsTotal: 13290,
    statusDistribution: { A: 2832, E: 3750, F: 193, H: 8, QA: 4, R: 505, T: 4, U: 299, V: 121, X: 4115 },
    economic: { quotas: 89993, payments: 1528, invoices: 0, applications: 5425, users: "pendiente (tabla auth_users)" },
    note: "QA difiere de LOCAL: incluye sourceType 'QA' (4 registros sintéticos) y NO tiene la columna vigente.",
  };

  const manifest = {
    generatedAt: new Date().toISOString(),
    sieTotal: sieCodes.size,
    qaTotal: qaCodes.size,
    intersection: intersection.length,
    missingCodes: missing.length,
    missingByDocType,
    extraCodes: extra.length,
    extraCodesList: extra,
    operationsProjected: {
      INSERT_ASSOCIATE_CODE: missing.length,
      UPDATE_INSTITUTIONAL_STATUS: "pendiente (requiere sourceType por código)",
      BACKFILL_VIGENTE: intersection.length,
      LOCAL_ONLY_RECORD: extra.length,
    },
    note: "Los 494 códigos faltantes de LOCAL son referenciales; QA tiene su propio conjunto faltante (aquí calculado por conjuntos exactos).",
  };

  const qaPreview = {
    generatedAt: new Date().toISOString(),
    source: "https://secure2.iimp.org:8443/servicio-eventos/api (PRODUCCION)",
    universeFingerprint: "baea666a215d8e9635c8fc6b788b310dd9d1f72080969631b3cd80cc4937d03b",
    universeUnchanged: true,
    qaBaseline,
    manifest,
  };

  writeFileSync(join(REPORT_DIR, "qa-baseline.json"), JSON.stringify(qaBaseline, null, 2), "utf8");
  writeFileSync(join(REPORT_DIR, "qa-preview.json"), JSON.stringify(qaPreview, null, 2), "utf8");
  writeFileSync(join(REPORT_DIR, "qa-manifest-summary.json"), JSON.stringify(manifest, null, 2), "utf8");

  console.log(JSON.stringify({ missing: missing.length, missingByDocType, extra: extra.length, extraList: extra, intersection: intersection.length }, null, 2));
}

main();
