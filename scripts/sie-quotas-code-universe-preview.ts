import dotenv from "dotenv";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { AssociatesApiClient } from "../modules/afiliaciones/associates-integration/Clients/AssociatesApiClient";
import { getAssociatesApiConfig } from "../modules/afiliaciones/associates-integration/Config/AssociatesApiConfig";
import { PrismaQuotaUniverseRepository } from "../modules/afiliaciones/quotas/Repositories/PrismaQuotaUniverseRepository";
import { QuotaCodeUniverseService } from "../modules/afiliaciones/quotas/Services/QuotaCodeUniverseService";
import type { QuotaCodeSelection } from "../modules/afiliaciones/quotas/Models/QuotaCodeUniverse";

// Base (.env) y luego override LOCAL (.env.local), para no usar la API de QA.
dotenv.config();
dotenv.config({ path: ".env.local", override: true });

/**
 * SIE-QUOTAS-FULL-MIGRATION-02 — PREVIEW del universo de códigos.
 *
 * Solo lectura. Enumera todos los SocCod (API o registros locales) y reporta
 * los 586 códigos multi-código sin cuota local. No escribe en la base.
 */

const REPORT_DIR = join(process.cwd(), "reports", "sie-quotas-full-migration-02");
const DEFAULT_PAGE_SIZE = 500;
const DEFAULT_MAX_PAGES = 100;
const DEFAULT_GAP_MS = 250;

type Args = { source: "api" | "records"; pageSize: number; maxPages: number; gapMs: number };

function parseArgs(argv: readonly string[]): Args {
  const args: Args = { source: "records", pageSize: DEFAULT_PAGE_SIZE, maxPages: DEFAULT_MAX_PAGES, gapMs: DEFAULT_GAP_MS };
  for (const raw of argv) {
    if (raw.startsWith("--source=")) {
      const value = raw.slice("--source=".length);
      if (value !== "api" && value !== "records") throw new Error("--source debe ser api o records.");
      args.source = value;
    } else if (raw.startsWith("--page-size=")) args.pageSize = positiveInt(raw, "--page-size");
    else if (raw.startsWith("--max-pages=")) args.maxPages = positiveInt(raw, "--max-pages");
    else if (raw.startsWith("--gap-ms=")) args.gapMs = nonNegativeInt(raw, "--gap-ms");
    else throw new Error(`Argumento no reconocido: ${raw.split("=")[0]}`);
  }
  return args;
}

function positiveInt(raw: string, flag: string): number {
  const value = Number(raw.slice(flag.length + 1));
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${flag} requiere un entero positivo.`);
  return value;
}

function nonNegativeInt(raw: string, flag: string): number {
  const value = Number(raw.slice(flag.length + 1));
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${flag} requiere un entero no negativo.`);
  return value;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const prisma = new PrismaClient();
  try {
    const repository = new PrismaQuotaUniverseRepository(prisma);
    const service = new QuotaCodeUniverseService(repository);
    let selection: QuotaCodeSelection;
    let apiError: string | null = null;

    if (args.source === "api") {
      try {
        const client = new AssociatesApiClient(getAssociatesApiConfig());
        selection = await service.resolveFromApi(client, {
          pageSize: args.pageSize,
          maxPages: args.maxPages,
          gapMs: args.gapMs,
          sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        });
      } catch (error) {
        apiError = error instanceof Error ? error.message : String(error);
        selection = await service.resolveFromRecords();
      }
    } else {
      selection = await service.resolveFromRecords();
    }

    const multiCodeWithoutQuota = await prisma.$queryRawUnsafe<Array<{ person_id: number; code: string }>>(`
      WITH mc AS (
        SELECT person_id FROM sie_associate_records
        WHERE person_id IS NOT NULL GROUP BY person_id HAVING count(*) > 1
      ),
      codes AS (
        SELECT s.person_id, trim(s.external_code) AS code
        FROM sie_associate_records s JOIN mc ON mc.person_id = s.person_id
      ),
      local AS (
        SELECT DISTINCT person_id, coalesce(soc_cod, institutional_code) AS code
        FROM associate_quotas WHERE coalesce(soc_cod, institutional_code) IS NOT NULL
      )
      SELECT c.code, c.person_id
      FROM codes c
      WHERE NOT EXISTS (SELECT 1 FROM local l WHERE l.person_id = c.person_id AND l.code = c.code)
      ORDER BY c.code`);

    const byCode = new Map(selection.candidates.map((candidate) => [candidate.code, candidate]));
    const withoutQuota = multiCodeWithoutQuota.map((row) => {
      const candidate = byCode.get(row.code);
      return {
        code: row.code,
        personId: row.person_id,
        status: candidate?.status ?? "MISSING_RECORD",
      };
    });
    const withoutQuotaByStatus: Record<string, number> = {};
    for (const row of withoutQuota) withoutQuotaByStatus[row.status] = (withoutQuotaByStatus[row.status] ?? 0) + 1;

    const nonLinked = selection.candidates
      .filter((candidate) => candidate.status !== "LINKED")
      .map((candidate) => ({ code: candidate.code, personId: candidate.personId, status: candidate.status, reasons: candidate.reasons }));

    const output = {
      generatedAt: new Date().toISOString(),
      mode: "PREVIEW",
      requestedSource: args.source,
      apiError,
      universe: selection.report,
      coverages: {
        distinctQuotaCodesLocal: 11159,
        previousUniverseCodes: 11827,
        multiCodeWithoutQuota: withoutQuota.length,
        multiCodeWithoutQuotaByStatus: withoutQuotaByStatus,
      },
      multiCodeWithoutQuota: withoutQuota,
      nonLinked,
      linkedSample: selection.candidates.filter((candidate) => candidate.status === "LINKED").slice(0, 20).map((candidate) => candidate.code),
    };

    mkdirSync(REPORT_DIR, { recursive: true });
    writeFileSync(join(REPORT_DIR, "code-universe-preview.json"), JSON.stringify(output, null, 2), "utf8");

    const lines = [
      "# Universo de códigos — PREVIEW",
      "",
      `- Fuente solicitada: ${args.source}`,
      `- Fuente efectiva: ${selection.report.source}${apiError ? " (fallback por error de API)" : ""}`,
      `- Códigos enumerados: **${selection.report.totalCodes}**`,
      `- LINKED: ${selection.report.linked}`,
      `- UNLINKED: ${selection.report.unlinked}`,
      `- MISSING_RECORD: ${selection.report.missingRecord}`,
      `- SPECIAL_CODE: ${selection.report.specialCode}`,
      `- AMBIGUOUS_IDENTITY: ${selection.report.ambiguous}`,
      `- INVALID_DOCUMENT: ${selection.report.invalidDocument}`,
      `- Páginas: ${selection.report.pages}; duplicados: ${selection.report.duplicates}`,
      `- Códigos multi-código sin cuota local: **${withoutQuota.length}**`,
      "",
      "| Estado 586/otros sin cuota | Códigos |",
      "|---|---:|",
      ...Object.entries(withoutQuotaByStatus).sort((a, b) => b[1] - a[1]).map(([k, v]) => `| ${k} | ${v} |`),
    ];
    if (apiError) lines.push("", `> Error API (fallback a registros): ${apiError}`);
    writeFileSync(join(REPORT_DIR, "code-universe-preview.md"), `${lines.join("\n")}\n`, "utf8");

    console.log(JSON.stringify({ status: "PREVIEW_OK", universe: selection.report, apiError, multiCodeWithoutQuota: withoutQuota.length }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(JSON.stringify({ status: "FAILED", message: error instanceof Error ? error.message : String(error) }));
  process.exitCode = 1;
});
