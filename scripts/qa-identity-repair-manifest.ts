import "dotenv/config";
import { config } from "dotenv";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { writeFileSync } from "node:fs";
import { prisma } from "@/lib/prisma";

config({ path: ".env.local", override: true });
const execFileAsync = promisify(execFile);

type LocalRecord = { personId: number | null; externalCode: string; linkStatus: string; sourceType: string };
type LocalQuota = {
  id: number;
  personId: number | null;
  institutionalCode: string | null;
  sourceKey: string;
  concept: string;
  quotaNumber: number | null;
  year: number;
  amount: string;
  currency: string;
  accountingStatus: string;
  periodStart: string | null;
  periodEnd: string | null;
  paidAt: string | null;
  receiptSerie: string | null;
  receiptNumber: string | null;
  legacyKey: string | null;
  contractVersion: string | null;
};
type SieCodeInfo = { orgCod: string; epe: string; code: string; status: string; fecIns: string };
type SieQuota = SieCodeInfo & { tip: string; year: number; ite: number; number: number | null; key: string; concept: string };
type Risk = "SAFE_RELABEL" | "SAFE_HISTORICAL_IMPORT" | "IDENTITY_CONFLICT" | "LEGACY_KEY_CONFLICT" | "POTENTIAL_ENROLLMENT_COLLISION" | "SNAPSHOT_UNVERIFIED" | "MANUAL_REVIEW";
type ManifestRow = {
  id: number | null;
  personId: number | null;
  currentSocCod: string | null;
  proposedSocCod: string | null;
  orgCod: string | null;
  socPagIte: number | null;
  sourceKey: string | null;
  proposedLegacyKey: string | null;
  evidence: Record<string, unknown>;
  preRepairHash: string | null;
  action: "RELABEL" | "IMPORT" | "NONE";
  risk: Risk;
  pilot?: "RELABEL" | "IMPORT";
};

const env = process.env;
const host = env.SIE_SQLSERVER_HOST?.trim();
const user = env.SIE_SQLSERVER_USER?.trim();
const password = env.SIE_SQLSERVER_PASSWORD;
const port = env.SIE_SQLSERVER_PORT?.trim() || "1435";
const database = env.SIE_SQLSERVER_DATABASE?.trim() || "siemax3";
const sqlcmdPath: string = env.SIE_SQLCMD_PATH?.trim() || "sqlcmd";
if (!host || !user || !password) throw new Error("Falta configuración SIE_SQLSERVER_*.");

function assertCode(value: string): string {
  const trimmed = value.trim();
  if (!/^[A-Za-z0-9_-]{1,20}$/.test(trimmed)) throw new Error("Código inválido.");
  return trimmed;
}
function batch<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) result.push(items.slice(index, index + size));
  return result;
}
function n(value: string | undefined): number | null {
  if (value == null || value === "" || value.toUpperCase() === "NULL") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
function date(value: Date | null): string | null { return value ? value.toISOString().slice(0, 10) : null; }
function hashRow(row: LocalQuota): string {
  return createHash("sha256").update(JSON.stringify({
    id: row.id, personId: row.personId, institutionalCode: row.institutionalCode, sourceKey: row.sourceKey,
    amount: row.amount, currency: row.currency, accountingStatus: row.accountingStatus,
    periodStart: row.periodStart, periodEnd: row.periodEnd, paidAt: row.paidAt,
    receiptSerie: row.receiptSerie, receiptNumber: row.receiptNumber,
    legacyKey: row.legacyKey, contractVersion: row.contractVersion,
  }), "utf8").digest("hex");
}
function conceptOf(tip: string): string { return tip === "C" ? "CUOTA" : "INSCRIPCION"; }
function keyOf(concept: string, year: number, number: number | null): string { return `${concept}|${year}|${concept === "CUOTA" ? number ?? "" : ""}`; }

async function querySqlServer(query: string): Promise<string[][]> {
  const { stdout, stderr } = await execFileAsync(sqlcmdPath, [
    "-S", `${host!},${port}`, "-U", user!, "-d", database, "-C", "-l", "10", "-t", "60", "-h", "-1", "-W", "-s", "|", "-Q", `SET NOCOUNT ON; ${query}`,
  ], { encoding: "utf8", timeout: 120000, maxBuffer: 100 * 1024 * 1024, env: { ...env, SQLCMDPASSWORD: password! } });
  if (stderr && stderr.trim() && !/rows affected/i.test(stderr)) throw new Error(`sqlcmd: ${stderr.trim()}`);
  return stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => line.split("|").map((part) => part.trim()));
}

async function main() {
  const personRows = await prisma.$queryRaw<Array<{ person_id: number }>>`SELECT person_id FROM sie_associate_records WHERE person_id IS NOT NULL GROUP BY person_id HAVING COUNT(*) > 1`;
  const personIds = personRows.map((row) => row.person_id);
  const records = await prisma.sieAssociateRecord.findMany({
    where: { personId: { in: personIds } },
    select: { personId: true, externalCode: true, linkStatus: true, sourceType: true },
    orderBy: { id: "asc" },
  }) as LocalRecord[];
  const rawQuotas = await prisma.associateQuota.findMany({
    where: { personId: { in: personIds } },
    select: {
      id: true, personId: true, institutionalCode: true, sourceKey: true, concept: true, quotaNumber: true, year: true,
      amount: true, currency: true, accountingStatus: true, periodStart: true, periodEnd: true, paidAt: true,
      receiptSerie: true, receiptNumber: true, legacyKey: true, contractVersion: true,
    },
  });
  const quotas: LocalQuota[] = rawQuotas.map((row) => ({
    ...row,
    amount: row.amount.toFixed(2),
    periodStart: date(row.periodStart),
    periodEnd: date(row.periodEnd),
    paidAt: date(row.paidAt),
  })) as LocalQuota[];
  const existingLegacyKeys = new Set((await prisma.associateQuota.findMany({ where: { legacyKey: { not: null } }, select: { legacyKey: true } })).map((row) => row.legacyKey!).filter(Boolean));

  const recordsByPerson = new Map<number, LocalRecord[]>();
  for (const record of records) {
    if (record.personId == null) continue;
    const list = recordsByPerson.get(record.personId) ?? [];
    list.push({ ...record, externalCode: record.externalCode.trim() });
    recordsByPerson.set(record.personId, list);
  }
  const quotasByPerson = new Map<number, LocalQuota[]>();
  for (const quota of quotas) {
    if (quota.personId == null) continue;
    const list = quotasByPerson.get(quota.personId) ?? [];
    list.push({ ...quota, institutionalCode: quota.institutionalCode?.trim() ?? null });
    quotasByPerson.set(quota.personId, list);
  }

  const localCodes = [...new Set(records.map((record) => record.externalCode.trim()).filter(Boolean))].map(assertCode);
  const codeInfo = new Map<string, SieCodeInfo>();
  for (const group of batch(localCodes, 150)) {
    const list = group.map((code) => `'${code.replace(/'/g, "''")}'`).join(",");
    const rows = await querySqlServer(`SELECT RTRIM(OrgCod), RTRIM(SocCod), RTRIM(SocEpeCod), ISNULL(RTRIM(SocStatus),''), ISNULL(CONVERT(varchar(10),SocFecIns,120),'') FROM dbo.AMSOC10 WHERE SocCod IN (${list});`);
    for (const row of rows) {
      const code = row[1]?.trim();
      if (code) codeInfo.set(code, { orgCod: row[0] ?? "001", code, epe: row[2] ?? "", status: row[3] ?? "", fecIns: row[4] ?? "" });
    }
  }
  const epeSet = [...new Set([...codeInfo.values()].map((info) => info.epe).filter(Boolean))];
  const sieCodesByEpe = new Map<string, SieCodeInfo[]>();
  const sieQuotasByEpe = new Map<string, SieQuota[]>();
  for (const group of batch(epeSet, 120)) {
    const list = group.map((epe) => `'${epe.replace(/'/g, "''")}'`).join(",");
    const rows = await querySqlServer(`SELECT RTRIM(s.OrgCod), RTRIM(s.SocEpeCod), RTRIM(s.SocCod), ISNULL(RTRIM(s.SocStatus),''), ISNULL(CONVERT(varchar(10),s.SocFecIns,120),''), ISNULL(RTRIM(q.SocPagTip),''), ISNULL(q.SocPagAni,0), ISNULL(q.SocPagIte,0), CASE WHEN q.SocPagTip='C' THEN ROW_NUMBER() OVER (PARTITION BY s.SocCod, q.SocPagTip ORDER BY q.SocPagIte) ELSE NULL END FROM dbo.AMSOC10 s LEFT JOIN dbo.AMSOC30 q ON q.OrgCod=s.OrgCod AND q.SocCod=s.SocCod WHERE s.SocEpeCod IN (${list}) ORDER BY s.SocEpeCod, s.SocCod, q.SocPagIte;`);
    for (const row of rows) {
      const epe = row[1] ?? "";
      const code = row[2] ?? "";
      if (!epe || !code) continue;
      const info: SieCodeInfo = { orgCod: row[0] ?? "001", code, epe, status: row[3] ?? "", fecIns: row[4] ?? "" };
      const codeList = sieCodesByEpe.get(epe) ?? [];
      if (!codeList.some((item) => item.code === code)) codeList.push(info);
      sieCodesByEpe.set(epe, codeList);
      const tip = row[5] ?? "";
      if (!tip) continue;
      const year = n(row[6]) ?? 0;
      const ite = n(row[7]) ?? 0;
      const number = n(row[8]);
      const concept = conceptOf(tip);
      const quota: SieQuota = { ...info, tip, year, ite, number, concept, key: keyOf(concept, year, number) };
      const quotaList = sieQuotasByEpe.get(epe) ?? [];
      quotaList.push(quota);
      sieQuotasByEpe.set(epe, quotaList);
    }
  }

  const rows: ManifestRow[] = [];
  const personPilotCandidates: Array<{ personId: number; relabels: number; unsafe: number; imports: number }> = [];
  const identityConflicts: Array<Record<string, unknown>> = [];
  let outlier: Record<string, unknown> | null = null;
  let case00034: Record<string, unknown> | null = null;

  for (const [personId, personRecords] of recordsByPerson) {
    if (personRecords.length > 10) {
      const epes = [...new Set(personRecords.map((record) => codeInfo.get(record.externalCode)?.epe).filter(Boolean))] as string[];
      const sieCodes = epes.flatMap((epe) => sieCodesByEpe.get(epe) ?? []);
      const sieQuotas = epes.flatMap((epe) => sieQuotasByEpe.get(epe) ?? []);
      outlier = { personId, localCodes: personRecords.length, linked: personRecords.filter((record) => record.linkStatus === "LINKED").length, localQuotas: quotasByPerson.get(personId)?.length ?? 0, epe: epes, sieCodes: sieCodes.length, sieQuotas: sieQuotas.length, statuses: [...new Set(sieCodes.map((code) => code.status))] };
      continue;
    }
    const epes = new Set(personRecords.map((record) => codeInfo.get(record.externalCode)?.epe).filter((epe): epe is string => Boolean(epe)));
    if (epes.size !== 1) {
      identityConflicts.push({ personId, codes: personRecords.map((record) => record.externalCode), epes: [...epes] });
      for (const local of quotasByPerson.get(personId) ?? []) {
        rows.push({ id: local.id, personId, currentSocCod: local.institutionalCode, proposedSocCod: null, orgCod: null, socPagIte: null, sourceKey: local.sourceKey, proposedLegacyKey: null, evidence: { reason: "IDENTITY_CONFLICT" }, preRepairHash: hashRow(local), action: "NONE", risk: "IDENTITY_CONFLICT" });
      }
      continue;
    }
    const epe = [...epes][0];
    const localPersonQuotas = quotasByPerson.get(personId) ?? [];
    if (localPersonQuotas.length === 0) continue;
    const sieCodes = sieCodesByEpe.get(epe) ?? [];
    const sieQuotas = sieQuotasByEpe.get(epe) ?? [];
    const inscriptionCodes = sieCodes.filter((code) => sieQuotas.some((quota) => quota.code === code.code && quota.tip !== "C"));
    const potentialInscription = inscriptionCodes.length > 1;
    const localKeys = new Set(localPersonQuotas.map((quota) => keyOf(quota.concept, quota.year, quota.quotaNumber)));
    let personRelabels = 0;
    let personUnsafe = 0;
    for (const local of localPersonQuotas) {
      const key = keyOf(local.concept, local.year, local.quotaNumber);
      const matches = sieQuotas.filter((quota) => quota.key === key);
      if (matches.length === 0) {
        rows.push({ id: local.id, personId, currentSocCod: local.institutionalCode, proposedSocCod: null, orgCod: null, socPagIte: null, sourceKey: local.sourceKey, proposedLegacyKey: null, evidence: { reason: "NO_SIE_MATCH", year: local.year, concept: local.concept, number: local.quotaNumber }, preRepairHash: hashRow(local), action: "NONE", risk: "SNAPSHOT_UNVERIFIED" });
        personUnsafe += 1;
        continue;
      }
      const codes = [...new Set(matches.map((match) => match.code))];
      if (codes.includes(local.institutionalCode ?? "") && codes.length === 1) {
        // identity already correct; no repair row needed.
        continue;
      }
      if (codes.length > 1 || matches.length > 1 || potentialInscription) {
        rows.push({ id: local.id, personId, currentSocCod: local.institutionalCode, proposedSocCod: codes.length === 1 ? codes[0] : null, orgCod: matches.length === 1 ? matches[0].orgCod : null, socPagIte: matches.length === 1 ? matches[0].ite : null, sourceKey: local.sourceKey, proposedLegacyKey: matches.length === 1 ? `SIE|${matches[0].orgCod}|${matches[0].code}|${matches[0].ite}` : null, evidence: { reason: "AMBIGUOUS_OR_INSCRIPTION", year: local.year, concept: local.concept, number: local.quotaNumber, codes, matches: matches.length }, preRepairHash: hashRow(local), action: "NONE", risk: potentialInscription ? "POTENTIAL_ENROLLMENT_COLLISION" : "MANUAL_REVIEW" });
        personUnsafe += 1;
        continue;
      }
      const actual = matches[0];
      const proposedLegacyKey = `SIE|${actual.orgCod}|${actual.code}|${actual.ite}`;
      const conflict = existingLegacyKeys.has(proposedLegacyKey);
      rows.push({ id: local.id, personId, currentSocCod: local.institutionalCode, proposedSocCod: actual.code, orgCod: actual.orgCod, socPagIte: actual.ite, sourceKey: local.sourceKey, proposedLegacyKey, evidence: { reason: "UNIQUE_PERIOD_MATCH", year: local.year, concept: local.concept, number: local.quotaNumber, localStatus: codeInfo.get(local.institutionalCode ?? "")?.status ?? null, localFecIns: codeInfo.get(local.institutionalCode ?? "")?.fecIns ?? null, actualStatus: actual.status, actualFecIns: actual.fecIns }, preRepairHash: hashRow(local), action: "RELABEL", risk: conflict ? "LEGACY_KEY_CONFLICT" : "SAFE_RELABEL" });
      if (conflict) personUnsafe += 1; else personRelabels += 1;
    }
    for (const sieQuota of sieQuotas) {
      if (localKeys.has(sieQuota.key)) continue;
      const proposedLegacyKey = `SIE|${sieQuota.orgCod}|${sieQuota.code}|${sieQuota.ite}`;
      const conflict = existingLegacyKeys.has(proposedLegacyKey);
      rows.push({ id: null, personId, currentSocCod: null, proposedSocCod: sieQuota.code, orgCod: sieQuota.orgCod, socPagIte: sieQuota.ite, sourceKey: null, proposedLegacyKey, evidence: { reason: "MISSING_IN_LOCAL", year: sieQuota.year, concept: sieQuota.concept, number: sieQuota.number, status: sieQuota.status, fecIns: sieQuota.fecIns }, preRepairHash: null, action: "IMPORT", risk: conflict ? "LEGACY_KEY_CONFLICT" : "SAFE_HISTORICAL_IMPORT" });
    }
    if (personId !== 5673) {
      personPilotCandidates.push({ personId, relabels: personRelabels, unsafe: personUnsafe, imports: 0 });
    }
  }

  const caseRows = rows.filter((row) => row.personId === 5673);
  const caseRelabels = caseRows.filter((row) => row.action === "RELABEL" && row.risk === "SAFE_RELABEL");
  const caseImports = caseRows.filter((row) => row.action === "IMPORT" && row.risk === "SAFE_HISTORICAL_IMPORT" && row.proposedSocCod === "00034");
  case00034 = { personId: 5673, relabels: caseRelabels.length, imports: caseImports.length, relabelCodes: [...new Set(caseRelabels.map((row) => row.proposedSocCod))], importCode: "00034" };

  const selectedOthers = personPilotCandidates
    .filter((candidate) => candidate.relabels > 0 && candidate.unsafe === 0)
    .sort((a, b) => (a.relabels === b.relabels ? a.personId - b.personId : a.relabels - b.relabels))
    .slice(0, 4);
  const selectedPersonIds = new Set<number>([5673, ...selectedOthers.map((candidate) => candidate.personId)]);
  for (const row of rows) {
    if (row.personId == null || !selectedPersonIds.has(row.personId)) continue;
    if (row.action === "RELABEL" && row.risk === "SAFE_RELABEL") row.pilot = "RELABEL";
    if (row.personId === 5673 && row.action === "IMPORT" && row.risk === "SAFE_HISTORICAL_IMPORT" && row.proposedSocCod === "00034") row.pilot = "IMPORT";
  }
  const pilotRows = rows.filter((row) => row.pilot != null);

  const byRisk: Record<string, number> = {};
  const byAction: Record<string, number> = {};
  for (const row of rows) { byRisk[row.risk] = (byRisk[row.risk] ?? 0) + 1; byAction[row.action] = (byAction[row.action] ?? 0) + 1; }
  const summary = {
    generatedAt: new Date().toISOString(),
    totalRows: rows.length,
    byRisk,
    byAction,
    case00034,
    pilot: {
      persons: selectedPersonIds.size,
      relabels: pilotRows.filter((row) => row.pilot === "RELABEL").length,
      imports: pilotRows.filter((row) => row.pilot === "IMPORT").length,
      selectedPersons: [...selectedPersonIds],
      others: selectedOthers,
    },
    identityConflicts,
    outlier,
  };

  writeFileSync("reports/sie-quotas-identity-repair-01/repair-manifest.json", JSON.stringify({ summary, rows }, null, 2));
  writeFileSync("reports/sie-quotas-identity-repair-01/pilot-manifest.json", JSON.stringify({ summary, rows: pilotRows }, null, 2));
  writeFileSync("reports/sie-quotas-identity-repair-01/manifest-summary.json", JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((error) => {
  console.error("[qa-identity-repair-manifest] Fallo.");
  if (error instanceof Error) console.error(error.message);
  process.exitCode = 1;
}).finally(async () => {
  await prisma.$disconnect();
});
