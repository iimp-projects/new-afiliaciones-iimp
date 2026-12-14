/**
 * SIE-ASSOCIATE-FULL-MIGRATION-V2-05-APPLY — VERIFY e idempotencia QA.
 * READ-ONLY. Compara el estado QA post-APPLY contra el universo SIE.
 */
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const REPORT_DIR = join(process.cwd(), "reports", "sie-associate-full-migration-v2-05");
const V2_03_UNIVERSE = join(process.cwd(), "reports", "sie-associate-full-migration-v2-03", "universe-hashed.jsonl");
const QA_RECORDS2 = "C:\\Users\\maxic\\AppData\\Local\\Temp\\opencode\\qa_records2.tsv";

type URow = { code: string; docType: string; docHash: string; tipo: string; vigente: boolean };

function main(): void {
  mkdirSync(REPORT_DIR, { recursive: true });
  const universe = readFileSync(V2_03_UNIVERSE, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l) as URow);
  const sieByCode = new Map(universe.map((r) => [r.code, r]));
  const sieCodes = new Set(universe.map((r) => r.code));

  const records = readFileSync(QA_RECORDS2, "utf8").split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split("|"));
  const qaCodes = new Set(records.map((r) => r[0]));

  const missing = [...sieCodes].filter((c) => !qaCodes.has(c));
  const extra = [...qaCodes].filter((c) => !sieCodes.has(c));

  let statusDrift = 0;
  let docTypeDrift = 0;
  let vigenteMismatch = 0;
  let matched = 0;
  for (const r of records) {
    const code = r[0];
    const sie = sieByCode.get(code);
    if (!sie) continue; // QA-TEST, etc.
    matched += 1;
    if (r[1] !== sie.tipo) statusDrift += 1;
    if (r[2] !== sie.docType) docTypeDrift += 1;
    const qaVigente = r[6];
    const sieVigente = sie.vigente ? "t" : "f";
    if (qaVigente !== sieVigente) vigenteMismatch += 1;
  }

  const result = {
    generatedAt: new Date().toISOString(),
    sieTotal: sieCodes.size,
    qaTotal: qaCodes.size,
    missingCodes: missing.length,
    extraCodes: extra,
    matched,
    statusDrift,
    docTypeDrift,
    vigenteMismatch,
    idempotent: missing.length === 0 && statusDrift === 0 && docTypeDrift === 0 && vigenteMismatch === 0,
    note: "idempotente si no quedan códigos faltantes ni deriva de estado/documento/vigencia.",
  };

  writeFileSync(join(REPORT_DIR, "qa-verify.json"), JSON.stringify(result, null, 2), "utf8");
  console.log(JSON.stringify(result, null, 2));
}

main();
