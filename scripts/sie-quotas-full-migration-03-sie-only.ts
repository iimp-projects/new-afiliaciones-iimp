import dotenv from "dotenv";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AssociatesApiClient } from "../modules/afiliaciones/associates-integration/Clients/AssociatesApiClient";
import { getAssociatesApiConfig } from "../modules/afiliaciones/associates-integration/Config/AssociatesApiConfig";
import { QuotaSieClient } from "../modules/afiliaciones/quotas/Services/QuotaSieClient";

dotenv.config();
dotenv.config({ path: ".env.local", override: true });

const DIR = join(process.cwd(), "reports", "sie-quotas-full-migration-03");
const TSV = join(DIR, "sie-amsoc10-codes.tsv");

type CodeRow = { code: string; personCode: string; status: string };

function readCodes(): CodeRow[] {
  if (!existsSync(TSV)) throw new Error("Falta sie-amsoc10-codes.tsv. Genérelo con sqlcmd (solo lectura).");
  return readFileSync(TSV, "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [code, personCode, status] = line.split("|");
      return { code: code.trim(), personCode: personCode?.trim() ?? "", status: status?.trim() ?? "" };
    });
}

async function runPool<T, R>(items: readonly T[], concurrency: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, async () => {
    while (true) {
      const current = cursor;
      cursor += 1;
      if (current >= items.length) return;
      results[current] = await worker(items[current]);
    }
  });
  await Promise.all(workers);
  return results;
}

async function main(): Promise<void> {
  const codes = readCodes();
  const coverage = JSON.parse(readFileSync(join(DIR, "coverage-by-code.json"), "utf8")) as Array<{ code: string }>;
  const processed = new Set(coverage.map((row) => row.code));
  const missing = codes.filter((row) => !processed.has(row.code));

  const client = new AssociatesApiClient(getAssociatesApiConfig());
  const sie = new QuotaSieClient(client, { maxAttempts: 3, circuitBreakerThreshold: 50, circuitBreakerCooldownMs: 5000 });

  const results = await runPool(missing, 4, async (row) => {
    const query = await sie.queryFinancialBySocCod(row.code);
    if (query.kind !== "STATE" || !query.state.status) {
      return { code: row.code, personCode: row.personCode, status: "SOURCE_ERROR", found: 0, error: query.kind === "FAILED" ? query.error.code : "NOT_FOUND" };
    }
    const cuotas = query.state.cuotas ?? [];
    return {
      code: row.code,
      personCode: query.state.codigoPersona ?? row.personCode,
      estadoAsociado: query.state.estadoAsociado ?? row.status,
      status: cuotas.length > 0 ? "HAS_QUOTAS" : "NO_QUOTAS",
      found: cuotas.length,
      error: null,
    };
  });

  const byStatus: Record<string, number> = {};
  const bySocStatus: Record<string, number> = {};
  for (const row of results) {
    byStatus[row.status] = (byStatus[row.status] ?? 0) + 1;
    const soc = (row as { estadoAsociado?: string }).estadoAsociado ?? missing.find((item) => item.code === row.code)?.status ?? "UNKNOWN";
    bySocStatus[soc] = (bySocStatus[soc] ?? 0) + 1;
  }
  const obligations = results.reduce((acc, row) => acc + row.found, 0);
  const output = {
    generatedAt: new Date().toISOString(),
    source: "SIE AMSOC10 (SQL Server LOCAL, solo lectura) vs api+records",
    amsoc10Codes: codes.length,
    processedCodes: processed.size,
    sieOnlyCodes: missing.length,
    obligationsInSieOnly: obligations,
    byStatus,
    bySocStatus,
    items: results,
  };
  writeFileSync(join(DIR, "directed-sie-only.json"), JSON.stringify(output, null, 2), "utf8");
  console.log(JSON.stringify({ status: "OK", amsoc10Codes: codes.length, processedCodes: processed.size, sieOnlyCodes: missing.length, obligationsInSieOnly: obligations, byStatus, bySocStatus }, null, 2));
}

main().catch((error) => {
  console.error(JSON.stringify({ status: "FAILED", message: error instanceof Error ? error.message : String(error) }));
  process.exitCode = 1;
});
