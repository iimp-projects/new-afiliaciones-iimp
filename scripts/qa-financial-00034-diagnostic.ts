import "dotenv/config";
import { config } from "dotenv";
import { prisma } from "@/lib/prisma";
import { AssociatesApiClient } from "@/modules/afiliaciones/associates-integration/Clients/AssociatesApiClient";
import type { SieFinancialQuotaState } from "@/modules/afiliaciones/associates-integration/Models/AssociateIntegration";
import { QuotaNormalizer } from "@/modules/afiliaciones/quotas/Services/QuotaNormalizer";

config({ path: ".env.local", override: true });

async function main() {
  const local = await prisma.associateQuota.findMany({
    where: { institutionalCode: "00034" },
    select: { id: true, personId: true, sourceKey: true, concept: true, quotaNumber: true, year: true, legacyKey: true, contractVersion: true },
    orderBy: [{ year: "asc" }, { concept: "asc" }],
  });
  const personIds = [...new Set(local.map((row) => row.personId).filter((id): id is number => id != null))];
  const persons = await prisma.person.findMany({ where: { id: { in: personIds } }, select: { id: true, documentType: true, documentNumber: true } });
  const records = await prisma.sieAssociateRecord.findMany({
    where: { personId: { in: personIds } },
    select: { id: true, externalCode: true, personId: true, linkStatus: true, sourceType: true },
    orderBy: { id: "asc" },
  });
  if (persons.length !== 1) throw new Error("Se esperaba una sola persona local para 00034.");
  const person = persons[0];
  const client = new AssociatesApiClient();
  const normalizer = new QuotaNormalizer();

  const [v2_00034, v2_04116] = await Promise.all([
    client.getFinancialQuotaStateBySocCod("00034"),
    client.getFinancialQuotaStateBySocCod("04116"),
  ]);
  const v1_00034 = await client.getQuotaStateBySocCod("00034");
  const v1_04116 = await client.getQuotaStateBySocCod("04116");

  function match(sourceKeys: Set<string>, state: SieFinancialQuotaState) {
    if (state.status !== true) return { count: 0, years: [], matchedSourceKeys: 0 };
    const normalized = normalizer.normalizeFinancial(state, {
      provider: "SIE",
      documentType: person.documentType,
      documentNumber: person.documentNumber,
      institutionalCode: state.socCod,
    });
    const matched = normalized.filter((quota) => quota.financial?.fallbackSourceKey && sourceKeys.has(quota.financial.fallbackSourceKey));
    return {
      count: normalized.length,
      years: [...new Set(normalized.map((quota) => quota.year))].sort(),
      matchedSourceKeys: matched.length,
      tipos: normalized.reduce<Record<string, number>>((acc, quota) => {
        acc[quota.financial?.quotaType ?? "?"] = (acc[quota.financial?.quotaType ?? "?"] ?? 0) + 1;
        return acc;
      }, {}),
    };
  }

  const sourceKeys = new Set(local.map((row) => row.sourceKey));
  const v2_00034_match = match(sourceKeys, v2_00034);
  const v2_04116_match = match(sourceKeys, v2_04116);

  console.log(JSON.stringify({
    code: "00034",
    local: {
      rows: local.length,
      years: [...new Set(local.map((row) => row.year))].sort(),
      concepts: local.reduce<Record<string, number>>((acc, row) => { acc[row.concept] = (acc[row.concept] ?? 0) + 1; return acc; }, {}),
      sourceKeys: local.map((row) => row.sourceKey),
      legacyKeys: local.filter((row) => row.legacyKey).length,
      contractV2: local.filter((row) => row.contractVersion === "v2").length,
    },
    localIdentity: {
      personId: person.id,
      documentType: person.documentType,
      records: records.map((record) => ({ code: record.externalCode, personId: record.personId, linkStatus: record.linkStatus, sourceType: record.sourceType })),
    },
    v1: {
      code034: v1_00034.status === true ? { status: true, count: v1_00034.cuotas.length, years: [...new Set(v1_00034.cuotas.map((quota) => quota.anno))].sort() } : { status: false, message: v1_00034.message },
      code04116: v1_04116.status === true ? { status: true, count: v1_04116.cuotas.length, years: [...new Set(v1_04116.cuotas.map((quota) => quota.anno))].sort() } : { status: false, message: v1_04116.message },
    },
    v2: {
      code034: { codigoPersona: v2_00034.status ? v2_00034.codigoPersona : null, ...v2_00034_match },
      code04116: { codigoPersona: v2_04116.status ? v2_04116.codigoPersona : null, ...v2_04116_match },
    },
    conclusion: {
      samePerson: v2_00034.status && v2_04116.status ? v2_00034.codigoPersona === v2_04116.codigoPersona : null,
      localRowsBelongTo04116: v2_04116_match.matchedSourceKeys === local.length,
      localRowsBelongTo00034: v2_00034_match.matchedSourceKeys > 0,
      doubleLinkedCodes: records.filter((record) => record.linkStatus === "LINKED").map((record) => record.externalCode),
    },
  }, null, 2));
}

main().catch((error) => {
  console.error("[qa-financial-00034-diagnostic] Fallo.");
  if (error instanceof Error) console.error(error.message);
  process.exitCode = 1;
});
