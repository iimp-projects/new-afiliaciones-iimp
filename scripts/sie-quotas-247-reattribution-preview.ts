import dotenv from "dotenv";
import { createHash } from "node:crypto";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";

/**
 * SIE-QUOTAS-FULL-MIGRATION-02 — diagnóstico de las cuotas sin código.
 *
 * Solo lectura. Genera un manifiesto PREVIEW de reatribución de las filas de
 * `associate_quotas` con `institutional_code IS NULL`. No escribe en la base.
 */

// Base (.env) y luego override LOCAL (.env.local).
dotenv.config();
dotenv.config({ path: ".env.local", override: true });

const REPORT_DIR = join(process.cwd(), "reports", "sie-quotas-full-migration-02");

type Row = {
  id: number;
  person_id: number;
  source_key: string;
  concept: string;
  quota_number: number | null;
  year: number;
  currency: string;
  amount: string;
  accounting_status: string;
  period_start: Date | null;
  period_end: Date | null;
  receipt_serie: string | null;
  receipt_number: string | null;
  legacy_key: string | null;
  soc_cod: string | null;
  institutional_code: string | null;
  provider: string;
  document_type: string;
  document_number_hash: string;
  person_document_number: string;
};

type LinkRecord = {
  personId: number | null;
  externalCode: string;
  linkStatus: string;
  documentNumber: string | null;
};

type Classification =
  | "SAFE_REATTRIBUTION"
  | "NATIVE_QUOTA_PROTECTED"
  | "ALREADY_CORRECT"
  | "AMBIGUOUS_IDENTITY"
  | "POTENTIAL_DUPLICATE"
  | "REQUIRES_REVIEW";

type ManifestItem = {
  id: number;
  personId: number;
  sourceKey: string;
  concept: string;
  year: number;
  quotaNumber: number | null;
  amount: string;
  currency: string;
  accountingStatus: string;
  periodStart: string | null;
  periodEnd: string | null;
  hasReceipts: boolean;
  classification: Classification;
  reasons: string[];
  before: { institutionalCode: null; socCod: null; legacyKey: null };
  proposed: { institutionalCode: string | null; socCod: string | null; legacyKey: null; legacyKeySource: "PENDING_V2" };
  evidence: { code: string | null; singleLinkedCode: boolean; documentHashMatch: boolean; linkedCodes: number };
};

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function isoDate(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

function codKey(personId: number, code: string, concept: string, year: number, quotaNumber: number | null): string {
  return `${personId}|${code}|${concept}|${year}|${quotaNumber ?? "null"}`;
}

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    const rows = await prisma.$queryRawUnsafe<Row[]>(`
      SELECT aq.id, aq.person_id, aq.source_key, aq.concept::text AS concept,
             aq.quota_number, aq.year, aq.currency, aq.amount::text AS amount,
             aq.accounting_status::text AS accounting_status,
             aq.period_start, aq.period_end, aq.receipt_serie, aq.receipt_number,
             aq.legacy_key, aq.soc_cod, aq.institutional_code, aq.provider,
             aq.document_type::text AS document_type, aq.document_number_hash,
             p.document_number AS person_document_number
      FROM associate_quotas aq
      JOIN persons p ON p.id = aq.person_id
      WHERE aq.institutional_code IS NULL
      ORDER BY aq.person_id, aq.year, aq.quota_number, aq.id`);

    const personIds = [...new Set(rows.map((row) => row.person_id))];
    const records = personIds.length
      ? await prisma.sieAssociateRecord.findMany({
          where: { personId: { in: personIds } },
          select: { personId: true, externalCode: true, linkStatus: true, documentNumber: true },
        })
      : [];
    const recordsByPerson = new Map<number, LinkRecord[]>();
    for (const record of records) {
      if (record.personId == null) continue;
      const list = recordsByPerson.get(record.personId) ?? [];
      list.push({ personId: record.personId, externalCode: record.externalCode, linkStatus: String(record.linkStatus), documentNumber: record.documentNumber });
      recordsByPerson.set(record.personId, list);
    }

    const coded = await prisma.associateQuota.findMany({
      where: { OR: [{ socCod: { not: null } }, { institutionalCode: { not: null } }] },
      select: { personId: true, socCod: true, institutionalCode: true, concept: true, year: true, quotaNumber: true },
    });
    const codedKeys = new Set<string>();
    for (const row of coded) {
      if (row.personId == null) continue;
      const code = row.socCod ?? row.institutionalCode;
      if (!code) continue;
      codedKeys.add(codKey(row.personId, code, row.concept, row.year, row.quotaNumber));
    }

    const items: ManifestItem[] = rows.map((row) => {
      const personRecords = recordsByPerson.get(row.person_id) ?? [];
      const linked = personRecords.filter((record) => record.linkStatus === "LINKED" && record.personId != null);
      const conflicts = personRecords.filter((record) => record.linkStatus === "CONFLICT");
      const reasons: string[] = [];
      let classification: Classification;
      let proposedCode: string | null = null;
      let hashMatch = false;

      if (row.provider !== "SIE") {
        classification = "NATIVE_QUOTA_PROTECTED";
        reasons.push("PROVIDER_NOT_SIE");
      } else if (row.legacy_key != null || row.soc_cod != null) {
        classification = "ALREADY_CORRECT";
        reasons.push("HAS_V2_IDENTITY");
      } else if (personRecords.length === 0) {
        classification = "AMBIGUOUS_IDENTITY";
        reasons.push("NO_SIE_LINK_RECORD");
      } else if (conflicts.length > 0) {
        classification = "AMBIGUOUS_IDENTITY";
        reasons.push("LINK_CONFLICT");
      } else if (linked.length !== 1) {
        classification = "AMBIGUOUS_IDENTITY";
        reasons.push(linked.length === 0 ? "NO_LINKED_CODE" : "MULTIPLE_LINKED_CODES");
      } else {
        const code = linked[0].externalCode.trim();
        proposedCode = code || null;
        hashMatch = typeof row.person_document_number === "string" && sha256(row.person_document_number) === row.document_number_hash;
        if (!proposedCode) {
          classification = "AMBIGUOUS_IDENTITY";
          reasons.push("EMPTY_LINKED_CODE");
        } else if (!hashMatch) {
          classification = "REQUIRES_REVIEW";
          reasons.push("DOCUMENT_HASH_MISMATCH");
        } else if (codedKeys.has(codKey(row.person_id, code, row.concept, row.year, row.quota_number))) {
          classification = "POTENTIAL_DUPLICATE";
          reasons.push("SAME_OBLIGATION_ALREADY_CODED");
        } else {
          classification = "SAFE_REATTRIBUTION";
          reasons.push("SINGLE_LINKED_CODE_AND_DOCUMENT_MATCH");
        }
      }

      return {
        id: row.id,
        personId: row.person_id,
        sourceKey: row.source_key,
        concept: row.concept,
        year: row.year,
        quotaNumber: row.quota_number,
        amount: row.amount,
        currency: row.currency,
        accountingStatus: row.accounting_status,
        periodStart: isoDate(row.period_start),
        periodEnd: isoDate(row.period_end),
        hasReceipts: Boolean(row.receipt_serie || row.receipt_number),
        classification,
        reasons,
        before: { institutionalCode: null, socCod: null, legacyKey: null },
        proposed: {
          institutionalCode: classification === "SAFE_REATTRIBUTION" ? proposedCode : null,
          socCod: classification === "SAFE_REATTRIBUTION" ? proposedCode : null,
          legacyKey: null,
          legacyKeySource: "PENDING_V2",
        },
        evidence: {
          code: proposedCode,
          singleLinkedCode: linked.length === 1,
          documentHashMatch: hashMatch,
          linkedCodes: linked.length,
        },
      };
    });

    const byClassification: Record<string, number> = {};
    for (const item of items) byClassification[item.classification] = (byClassification[item.classification] ?? 0) + 1;

    const manifest = {
      generatedAt: new Date().toISOString(),
      mode: "PREVIEW",
      source: "LOCAL_ONLY",
      note: "No se ejecutó ninguna reatribución. legacyKey requiere verificación v2 por SocCod.",
      totals: {
        rows: items.length,
        persons: personIds.length,
        byClassification,
      },
      pendingV2: items.filter((item) => item.classification === "SAFE_REATTRIBUTION").length,
      items,
    };

    mkdirSync(REPORT_DIR, { recursive: true });
    writeFileSync(join(REPORT_DIR, "247-reattribution-preview.json"), JSON.stringify(manifest, null, 2), "utf8");

    const lines = [
      "# 247 cuotas sin código institucional — PREVIEW",
      "",
      `- Filas: **${items.length}**`,
      `- Personas: **${personIds.length}**`,
      `- Generado: ${manifest.generatedAt}`,
      "",
      "| Clasificación | Filas |",
      "|---|---:|",
      ...Object.entries(byClassification).sort((a, b) => b[1] - a[1]).map(([k, v]) => `| ${k} | ${v} |`),
      "",
      "> SAFE_REATTRIBUTION propone `institutional_code`/`soc_cod` a partir del único código vinculado. `legacy_key` queda pendiente de la consulta v2 por SocCod.",
    ];
    writeFileSync(join(REPORT_DIR, "247-reattribution-preview.md"), `${lines.join("\n")}\n`, "utf8");

    console.log(JSON.stringify({ status: "PREVIEW_OK", totals: manifest.totals, pendingV2: manifest.pendingV2 }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(JSON.stringify({ status: "FAILED", message: error instanceof Error ? error.message : String(error) }));
  process.exitCode = 1;
});
