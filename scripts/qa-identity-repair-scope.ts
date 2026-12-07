import "dotenv/config";
import { config } from "dotenv";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { prisma } from "@/lib/prisma";

config({ path: ".env.local", override: true });
const execFileAsync = promisify(execFile);

type LocalRecord = { personId: number | null; externalCode: string; linkStatus: string; sourceType: string };
type LocalQuota = { personId: number | null; institutionalCode: string | null; concept: string; quotaNumber: number | null; year: number };
type SieCodeInfo = { epe: string; code: string; status: string; fecIns: string };
type SieQuota = { epe: string; code: string; status: string; fecIns: string; tip: string; year: number; ite: number; number: number | null; key: string };

const env = process.env;
const host = env.SIE_SQLSERVER_HOST?.trim();
const user = env.SIE_SQLSERVER_USER?.trim();
const password = env.SIE_SQLSERVER_PASSWORD;
const port = env.SIE_SQLSERVER_PORT?.trim() || "1435";
const database = env.SIE_SQLSERVER_DATABASE?.trim() || "siemax3";
const sqlcmdPath: string = env.SIE_SQLCMD_PATH?.trim() || "sqlcmd";
if (!host || !user || !password) throw new Error("Falta configuración SIE_SQLSERVER_* en .env.local.");

function assertCode(value: string): string {
  const trimmed = value.trim();
  if (!/^[A-Za-z0-9_-]{1,20}$/.test(trimmed)) throw new Error("Código institucional inválido.");
  return trimmed;
}

function batch<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) result.push(items.slice(index, index + size));
  return result;
}

async function querySqlServer(query: string): Promise<string[][]> {
  const { stdout, stderr } = await execFileAsync(sqlcmdPath, [
    "-S", `${host!},${port}`,
    "-U", user!,
    "-d", database,
    "-C",
    "-l", "10",
    "-t", "60",
    "-h", "-1",
    "-W",
    "-s", "|",
    "-Q", `SET NOCOUNT ON; ${query}`,
  ], { encoding: "utf8", timeout: 120000, maxBuffer: 50 * 1024 * 1024, env: { ...env, SQLCMDPASSWORD: password! } });
  if (stderr && stderr.trim() && !/rows affected/i.test(stderr)) throw new Error(`sqlcmd: ${stderr.trim()}`);
  return stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => line.split("|").map((part) => part.trim()));
}

function n(value: string | undefined): number | null {
  if (value == null || value === "" || value.toUpperCase() === "NULL") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function keyOf(tip: string, year: number, number: number | null): string {
  const concept = tip === "C" ? "CUOTA" : "INSCRIPCION";
  return `${concept}|${year}|${tip === "C" ? number ?? "" : ""}`;
}

async function main() {
  const personRows = await prisma.$queryRaw<Array<{ person_id: number }>>`
    SELECT person_id FROM sie_associate_records WHERE person_id IS NOT NULL GROUP BY person_id HAVING COUNT(*) > 1
  `;
  const personIds = personRows.map((row) => row.person_id);
  const records = await prisma.sieAssociateRecord.findMany({
    where: { personId: { in: personIds } },
    select: { personId: true, externalCode: true, linkStatus: true, sourceType: true },
    orderBy: { id: "asc" },
  }) as LocalRecord[];
  const quotas = await prisma.associateQuota.findMany({
    where: { personId: { in: personIds } },
    select: { personId: true, institutionalCode: true, concept: true, quotaNumber: true, year: true },
  }) as LocalQuota[];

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
    const inList = group.map((code) => `'${code.replace(/'/g, "''")}'`).join(",");
    const rows = await querySqlServer(`SELECT RTRIM(SocCod), RTRIM(SocEpeCod), ISNULL(RTRIM(SocStatus),''), ISNULL(CONVERT(varchar(10),SocFecIns,120),'') FROM dbo.AMSOC10 WHERE SocCod IN (${inList});`);
    for (const row of rows) {
      const code = row[0]?.trim();
      if (!code) continue;
      codeInfo.set(code, { code, epe: row[1] ?? "", status: row[2] ?? "", fecIns: row[3] ?? "" });
    }
  }

  const epeSet = [...new Set([...codeInfo.values()].map((info) => info.epe).filter(Boolean))];
  const sieCodesByEpe = new Map<string, SieCodeInfo[]>();
  const sieQuotasByEpe = new Map<string, SieQuota[]>();
  for (const group of batch(epeSet, 120)) {
    const inList = group.map((epe) => `'${epe.replace(/'/g, "''")}'`).join(",");
    const rows = await querySqlServer(`SELECT RTRIM(s.SocEpeCod), RTRIM(s.SocCod), ISNULL(RTRIM(s.SocStatus),''), ISNULL(CONVERT(varchar(10),s.SocFecIns,120),''), ISNULL(RTRIM(q.SocPagTip),''), ISNULL(q.SocPagAni,0), ISNULL(q.SocPagIte,0), CASE WHEN q.SocPagTip='C' THEN ROW_NUMBER() OVER (PARTITION BY s.SocCod, q.SocPagTip ORDER BY q.SocPagIte) ELSE NULL END FROM dbo.AMSOC10 s LEFT JOIN dbo.AMSOC30 q ON q.OrgCod=s.OrgCod AND q.SocCod=s.SocCod WHERE s.SocEpeCod IN (${inList}) ORDER BY s.SocEpeCod, s.SocCod, q.SocPagIte;`);
    for (const row of rows) {
      const epe = row[0] ?? "";
      const code = row[1] ?? "";
      if (!epe || !code) continue;
      const info: SieCodeInfo = { epe, code, status: row[2] ?? "", fecIns: row[3] ?? "" };
      const codeList = sieCodesByEpe.get(epe) ?? [];
      if (!codeList.some((item) => item.code === code)) codeList.push(info);
      sieCodesByEpe.set(epe, codeList);
      const tip = row[4] ?? "";
      if (!tip) continue;
      const year = n(row[5]) ?? 0;
      const ite = n(row[6]) ?? 0;
      const number = n(row[7]);
      const quota: SieQuota = { ...info, tip, year, ite, number, key: keyOf(tip, year, number) };
      const quotaList = sieQuotasByEpe.get(epe) ?? [];
      quotaList.push(quota);
      sieQuotasByEpe.set(epe, quotaList);
    }
  }

  const epeToLocalPersons = new Map<string, Set<number>>();
  const identityConflicts = new Set<number>();
  const identityConflictSamples: Array<Record<string, unknown>> = [];
  for (const [personId, personRecords] of recordsByPerson) {
    const epes = new Set(personRecords.map((record) => codeInfo.get(record.externalCode)?.epe).filter((epe): epe is string => Boolean(epe)));
    if (epes.size !== 1) {
      identityConflicts.add(personId);
      if (identityConflictSamples.length < 5) identityConflictSamples.push({ personId, codes: personRecords.map((record) => record.externalCode), epes: [...epes] });
      continue;
    }
    for (const epe of epes) {
      const set = epeToLocalPersons.get(epe) ?? new Set<number>();
      set.add(personId);
      epeToLocalPersons.set(epe, set);
    }
  }

  for (const [epe, set] of epeToLocalPersons) { if (set.size > 1) { for (const personId of set) identityConflicts.add(personId); if (identityConflictSamples.length < 5) identityConflictSamples.push({ epe, sharedPersons: [...set] }); } }

  const linkCountDistribution: Record<string, number> = {};
  let localDoubleLinked = 0;
  for (const personRecords of recordsByPerson.values()) {
    const linked = personRecords.filter((record) => record.linkStatus === "LINKED").length;
    linkCountDistribution[String(linked)] = (linkCountDistribution[String(linked)] ?? 0) + 1;
    if (linked > 1) localDoubleLinked += 1;
  }

  const main: {
    persons: number;
    localQuotas: number;
    correct: number;
    mislabelled: number;
    ambiguous: number;
    noMatch: number;
    affectedMislabelledPersons: Set<number>;
    missing: number;
    missingPersons: Set<number>;
    collisionC: number;
    collisionPersons: Set<number>;
    collisionInscriptions: number;
    codesNotFound: number;
    mislabels: Array<Record<string, unknown>>;
    missingSamples: Array<Record<string, unknown>>;
    collisionSamples: Array<Record<string, unknown>>;
    noMatchSamples: Array<Record<string, unknown>>;
  } = { persons: 0, localQuotas: 0, correct: 0, mislabelled: 0, ambiguous: 0, noMatch: 0, affectedMislabelledPersons: new Set(), missing: 0, missingPersons: new Set(), collisionC: 0, collisionPersons: new Set(), collisionInscriptions: 0, codesNotFound: 0, mislabels: [], missingSamples: [], collisionSamples: [], noMatchSamples: [] };

  let outlier: Record<string, unknown> | null = null;
  for (const [personId, personRecords] of recordsByPerson) {
    if (personRecords.length > 10) {
      const epes = [...new Set(personRecords.map((record) => codeInfo.get(record.externalCode)?.epe).filter(Boolean))] as string[];
      const sieCodes = epes.flatMap((epe) => sieCodesByEpe.get(epe) ?? []);
      const sieQuotas = epes.flatMap((epe) => sieQuotasByEpe.get(epe) ?? []);
      outlier = {
        personId,
        localCodes: personRecords.length,
        linked: personRecords.filter((record) => record.linkStatus === "LINKED").length,
        localQuotas: quotasByPerson.get(personId)?.length ?? 0,
        epe: epes,
        sieCodes: sieCodes.length,
        sieQuotas: sieQuotas.length,
        statuses: [...new Set(sieCodes.map((code) => code.status))],
        fecIns: [...new Set(sieCodes.map((code) => code.fecIns).filter(Boolean))],
      };
      continue;
    }
    const epes = new Set(personRecords.map((record) => codeInfo.get(record.externalCode)?.epe).filter((epe): epe is string => Boolean(epe)));
    if (epes.size !== 1) { identityConflicts.add(personId); continue; }
    const epe = [...epes][0];
    const localPersonQuotas = quotasByPerson.get(personId) ?? [];
    const sieQuotas = sieQuotasByEpe.get(epe) ?? [];
    const sieCodes = sieCodesByEpe.get(epe) ?? [];
    if (localPersonQuotas.length === 0) continue;
    main.persons += 1;
    main.localQuotas += localPersonQuotas.length;
    const localKeys = new Set(localPersonQuotas.map((quota) => `${quota.concept}|${quota.year}|${quota.concept === "CUOTA" ? quota.quotaNumber ?? "" : ""}`));
    const mislabelSamples: Array<Record<string, unknown>> = [];
    for (const quota of localPersonQuotas) {
      const localCode = quota.institutionalCode ?? "";
      if (!codeInfo.has(localCode)) main.codesNotFound += 1;
      const key = `${quota.concept}|${quota.year}|${quota.concept === "CUOTA" ? quota.quotaNumber ?? "" : ""}`;
      const matches = sieQuotas.filter((sieQuota) => sieQuota.key === key);
      if (matches.length === 0) { main.noMatch += 1; if (main.noMatchSamples.length < 20) main.noMatchSamples.push({ personId, localCode, year: quota.year, concept: quota.concept, number: quota.quotaNumber }); continue; }
      const codes = [...new Set(matches.map((match) => match.code))];
      if (codes.includes(localCode)) { main.correct += 1; continue; }
      if (codes.length === 1) {
        main.mislabelled += 1;
        main.affectedMislabelledPersons.add(personId);
        const actualCode = codes[0];
        const actual = matchInfo(actualCode, sieCodes, sieQuotas);
        const local = matchInfo(localCode, sieCodes, sieQuotas);
        mislabelSamples.push({ personId, localCode, actualCode, year: quota.year, concept: quota.concept, number: quota.quotaNumber, localStatus: local?.status ?? null, localFecIns: local?.fecIns ?? null, actualStatus: actual?.status ?? null, actualFecIns: actual?.fecIns ?? null });
      } else {
        main.ambiguous += 1;
      }
    }
    main.mislabels.push(...mislabelSamples.slice(0, 3));
    for (const sieQuota of sieQuotas) {
      if (localKeys.has(sieQuota.key)) continue;
      main.missing += 1;
      main.missingPersons.add(personId);
      if (main.missingSamples.length < 20) main.missingSamples.push({ personId, code: sieQuota.code, year: sieQuota.year, concept: sieQuota.tip === "C" ? "CUOTA" : "INSCRIPCION", number: sieQuota.number, status: sieQuota.status, fecIns: sieQuota.fecIns });
    }
    const cGroups = new Map<string, Set<string>>();
    for (const sieQuota of sieQuotas) {
      if (sieQuota.tip !== "C") continue;
      const set = cGroups.get(sieQuota.key) ?? new Set<string>();
      set.add(sieQuota.code);
      cGroups.set(sieQuota.key, set);
    }
    for (const [key, codes] of cGroups) {
      if (codes.size <= 1) continue;
      main.collisionC += 1;
      main.collisionPersons.add(personId);
      if (main.collisionSamples.length < 20) main.collisionSamples.push({ personId, key, codes: [...codes] });
    }
    if (sieCodes.filter((code) => sieQuotas.some((quota) => quota.code === code.code && quota.tip !== "C")).length > 1) main.collisionInscriptions += 1;
  }

  const case00034 = (() => {
    const personId = 5673;
    const localRows = quotasByPerson.get(personId) ?? [];
    const personRecords = recordsByPerson.get(personId) ?? [];
    const epe = personRecords.map((record) => codeInfo.get(record.externalCode)?.epe).find(Boolean) ?? null;
    const sieQuotas = epe ? sieQuotasByEpe.get(epe) ?? [] : [];
    const localByCode = new Map<string, number>();
    for (const row of localRows) localByCode.set(row.institutionalCode ?? "", (localByCode.get(row.institutionalCode ?? "") ?? 0) + 1);
    const sieByCode = new Map<string, number>();
    for (const quota of sieQuotas) sieByCode.set(quota.code, (sieByCode.get(quota.code) ?? 0) + 1);
    return { personId, epe, localCodes: personRecords.map((record) => record.externalCode), linked: personRecords.filter((record) => record.linkStatus === "LINKED").map((record) => record.externalCode), localQuotas: localRows.length, localByCode: Object.fromEntries(localByCode), sieByCode: Object.fromEntries(sieByCode), localYears: [...new Set(localRows.map((row) => row.year))].sort(), sieYears: [...new Set(sieQuotas.map((quota) => quota.year))].sort() };
  })();

  const linkDistribution = Object.fromEntries(Object.entries(linkCountDistribution).sort((a, b) => Number(a[0]) - Number(b[0])));
  const result = {
    generatedAt: new Date().toISOString(),
    local: {
      multiCodePersons: recordsByPerson.size,
      doubleLinkedPersons: localDoubleLinked,
      linkCountDistribution: linkDistribution,
      localCodes: localCodes.length,
      localQuotasForMultiCodePersons: quotas.length,
    },
    sie: { multiCodePersons: Number((await querySqlServer("SELECT COUNT(*) FROM (SELECT SocEpeCod FROM dbo.AMSOC10 GROUP BY SocEpeCod HAVING COUNT(*)>1) t;"))[0]?.[0] ?? 0) },
    scope: {
      personsWithLocalQuotas: main.persons,
      localQuotas: main.localQuotas,
      correct: main.correct,
      mislabelled: main.mislabelled,
      ambiguous: main.ambiguous,
      noMatch: main.noMatch,
      affectedMislabelledPersons: main.affectedMislabelledPersons.size,
      missingQuotas: main.missing,
      missingPersons: main.missingPersons.size,
      sourceKeyCollisionC: main.collisionC,
      sourceKeyCollisionPersons: main.collisionPersons.size,
      inscriptionCollisionPersons: main.collisionInscriptions,
      localCodesNotFoundInSie: main.codesNotFound,
      identityConflictPersons: identityConflicts.size,
    },
    representatives: {
      case00034,
      mislabels: main.mislabels.slice(0, 10),
      missing: main.missingSamples,
      collisions: main.collisionSamples,
      noMatch: main.noMatchSamples,
      identityConflicts: identityConflictSamples,
      outlier,
    },
  };
  console.log(JSON.stringify(result, null, 2));
}

function matchInfo(code: string, codes: SieCodeInfo[], quotas: SieQuota[]): SieCodeInfo | null {
  return codes.find((item) => item.code === code) ?? quotas.find((item) => item.code === code) ?? null;
}

main().catch((error) => {
  console.error("[qa-identity-repair-scope] Fallo.");
  if (error instanceof Error) console.error(error.message);
  process.exitCode = 1;
}).finally(async () => {
  await prisma.$disconnect();
});
