import "dotenv/config";
import { config } from "dotenv";
import { writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { prisma } from "@/lib/prisma";

config({ path: ".env.local", override: true });

async function main() {
  const target = await prisma.associateQuota.findFirst({
    where: { socCod: "04116", legacyKey: { not: null } },
    orderBy: { id: "asc" },
    select: { id: true, institutionalCode: true, socCod: true, legacyKey: true, originalAmount: true, amount: true },
  });
  assert.ok(target, "No hay fila piloto 04116 para probar rollback.");
  const before = { institutionalCode: target.institutionalCode, socCod: target.socCod, legacyKey: target.legacyKey, amount: target.amount.toFixed(4), originalAmount: target.originalAmount?.toFixed(4) ?? null };

  await prisma.$transaction(async (tx) => {
    await tx.associateQuota.update({ where: { id: target.id }, data: { institutionalCode: "ROLLBACK_TEST" } });
    throw new Error("rollback forzado");
  }).catch(() => undefined);

  const afterRow = await prisma.associateQuota.findUnique({ where: { id: target.id }, select: { institutionalCode: true, socCod: true, legacyKey: true, originalAmount: true, amount: true } });
  assert.ok(afterRow);
  const after = { institutionalCode: afterRow.institutionalCode, socCod: afterRow.socCod, legacyKey: afterRow.legacyKey, amount: afterRow.amount.toFixed(4), originalAmount: afterRow.originalAmount?.toFixed(4) ?? null };
  assert.deepEqual(after, before);

  const tariffs = await prisma.$queryRaw<Array<{ count: number; checksum: string }>>`
    SELECT COUNT(*)::int AS count,
           md5(coalesce(string_agg(id::text||'|'||year::text||'|'||membership_category::text||'|'||variant::text||'|'||amount::text||'|'||currency||'|'||status::text, ',' ORDER BY id),'')) AS checksum
    FROM quota_tariffs
  `;
  assert.equal(tariffs[0].count, 109);
  const result = { targetId: target.id, before, after, rollbackOk: true, tariffs: tariffs[0] };
  writeFileSync("reports/sie-quotas-identity-repair-01/rollback-transactional.json", JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  console.error("[qa-identity-repair-rollback-test] Fallo.");
  if (error instanceof Error) console.error(error.message);
  process.exitCode = 1;
}).finally(async () => {
  await prisma.$disconnect();
});
