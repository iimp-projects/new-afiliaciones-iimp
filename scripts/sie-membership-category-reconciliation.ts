import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { maskDocument } from "../modules/afiliaciones/associates-integration/Services/SieActiveCodeSyncService";
import { assertExecutionTarget } from "./sie-execution-guard";

/**
 * Reconcilia la categoría local de `sie_associate_records` con la categoría
 * vigente en SIE para miembros reincorporados.
 *
 * Contexto: la migración histórica tomó un snapshot de la categoría SIE. Si un
 * asociado pagó una reincorporación después, las cuotas SIE quedan con
 * `membershipType = Activo/Estudiante` y periodos vigentes, pero el registro
 * `sie_associate_records` conserva la categoría anterior (X/R/U/F). El listado
 * de Asociados filtra por esa categoría local, por lo que el reincorporado
 * queda oculto por defecto.
 *
 * Criterio (determinista y acotado):
 *  - registro SIE LINKED con categoría local X/R/U/F;
 *  - existe una cuota SIE pagada, con periodo que cubre el momento actual y
 *    `membershipType` en {Activo, Estudiante};
 *  - se actualiza `sourceType`, `sourceDescription` y `categoryId` a A/E.
 *
 * Seguridades:
 *  - DRY-RUN por defecto; `execute` exige el argumento `confirm`;
 *  - guarda de entorno compartida (`assertExecutionTarget`);
 *  - idempotente: tras actualizar, la categoría deja de ser X/R/U/F;
 *  - revalida la categoría dentro de la transacción para no pisar un cambio
 *    concurrente;
 *  - conflictos (más de un tipo de cuota vigente o categoría destino ausente)
 *    se reportan para revisión manual y no se escriben.
 *
 * Uso:
 *   npx tsx scripts/sie-membership-category-reconciliation.ts                 # dry-run
 *   npx tsx scripts/sie-membership-category-reconciliation.ts execute confirm # aplica
 *   npx tsx scripts/sie-membership-category-reconciliation.ts --document=42229293
 */

const NON_VIGENTE = ["X", "R", "U", "F"];
const QUOTA_TYPE_TO_CATEGORY: Record<string, string> = { Activo: "A", Estudiante: "E" };
const SAMPLE_SIZE = 20;

type CandidateRow = {
  sie_id: number;
  external_code: string;
  person_id: number;
  current_category_code: string;
  current_source_type: string;
  document_number: string;
  first_name: string;
  paternal_last_name: string;
  quota_types: string[];
  latest_period_end: Date | null;
};

type Outcome =
  | { kind: "RESOLVED"; targetCode: string; targetName: string; targetCategoryId: number }
  | { kind: "MANUAL_REVIEW"; reason: string }
  | { kind: "SKIP"; reason: string };

type Evaluated = { row: CandidateRow; outcome: Outcome };

function parseDocumentFilter(argv: string[]): string | null {
  const raw = argv.find((arg) => arg.startsWith("--document="));
  if (!raw) return null;
  const value = raw.slice("--document=".length).trim();
  return value.length > 0 ? value : null;
}

function candidateQuery(hasDocumentFilter: boolean): string {
  return `
    SELECT s.id AS sie_id,
           s.external_code,
           s.person_id,
           c.code AS current_category_code,
           s.source_type AS current_source_type,
           p.document_number,
           p.first_name,
           p.paternal_last_name,
           array_agg(DISTINCT q.membership_type) AS quota_types,
           max(q.period_end) AS latest_period_end
    FROM sie_associate_records s
    JOIN persons p ON p.id = s.person_id
    JOIN membership_categories c ON c.id = s.category_id
    JOIN associate_quotas q ON q.person_id = s.person_id
    WHERE s.provider = 'SIE'
      AND s.link_status = 'LINKED'
      AND c.code IN ('X','R','U','F')
      AND q.membership_type IN ('Activo','Estudiante')
      AND q.paid_at IS NOT NULL
      AND q.period_start IS NOT NULL
      AND q.period_end IS NOT NULL
      AND q.period_start <= now()
      AND q.period_end >= now()
      ${hasDocumentFilter ? "AND p.document_number = $1" : ""}
    GROUP BY s.id, s.external_code, s.person_id, c.code, s.source_type, p.document_number, p.first_name, p.paternal_last_name
    ORDER BY s.id
  `;
}

function evaluate(
  row: CandidateRow,
  categoryByCode: Map<string, { id: number; code: string; name: string }>,
): Outcome {
  if (!NON_VIGENTE.includes(row.current_category_code)) {
    return { kind: "SKIP", reason: "CATEGORY_CHANGED_CONCURRENTLY" };
  }
  const distinctTypes = [...new Set((row.quota_types ?? []).filter((type) => type.length > 0))];
  if (distinctTypes.length === 0) {
    return { kind: "MANUAL_REVIEW", reason: "NO_VIGENTE_QUOTA_TYPE" };
  }
  if (distinctTypes.length > 1) {
    return { kind: "MANUAL_REVIEW", reason: `MULTIPLE_QUOTA_TYPES:${distinctTypes.join(",")}` };
  }
  const targetCode = QUOTA_TYPE_TO_CATEGORY[distinctTypes[0]];
  if (!targetCode) {
    return { kind: "MANUAL_REVIEW", reason: `UNMAPPED_QUOTA_TYPE:${distinctTypes[0]}` };
  }
  const target = categoryByCode.get(targetCode);
  if (!target) {
    return { kind: "MANUAL_REVIEW", reason: `TARGET_CATEGORY_MISSING:${targetCode}` };
  }
  return { kind: "RESOLVED", targetCode: target.code, targetName: target.name, targetCategoryId: target.id };
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const mode = argv[0] === "execute" ? "execute" : "dry-run";
  const confirmed = argv.includes("confirm");
  assertExecutionTarget(process.argv);

  const documentFilter = parseDocumentFilter(argv);
  const prisma = new PrismaClient();
  const result: Record<string, unknown> = { mode, error: null };

  try {
    if (mode === "execute" && !confirmed) {
      result.status = "BLOCKED";
      result.reason = "EXECUTE_REQUIRES_CONFIRM";
      console.log(JSON.stringify(result, null, 2));
      return;
    }

    const categories = await prisma.membershipCategory.findMany({ select: { id: true, code: true, name: true } });
    const categoryByCode = new Map(categories.map((category) => [category.code, category]));

    const rows = await prisma.$queryRawUnsafe<CandidateRow[]>(
      candidateQuery(documentFilter !== null),
      ...(documentFilter !== null ? [documentFilter] : []),
    );

    const evaluated: Evaluated[] = rows.map((row) => ({ row, outcome: evaluate(row, categoryByCode) }));
    const resolved = evaluated.filter((item): item is Evaluated & { outcome: Extract<Outcome, { kind: "RESOLVED" }> } => item.outcome.kind === "RESOLVED");
    const review = evaluated.filter((item) => item.outcome.kind === "MANUAL_REVIEW");
    const skipped = evaluated.filter((item) => item.outcome.kind === "SKIP");

    const byTransition: Record<string, number> = {};
    for (const { row, outcome } of resolved) {
      const key = `${row.current_category_code}->${outcome.targetCode}`;
      byTransition[key] = (byTransition[key] ?? 0) + 1;
    }

    const sample = resolved.slice(0, SAMPLE_SIZE).map(({ row, outcome }) => ({
      document: maskDocument(row.document_number),
      personId: row.person_id,
      externalCode: row.external_code,
      from: row.current_category_code,
      to: outcome.targetCode,
    }));

    let applied = 0;
    let skippedConcurrent = 0;

    if (mode === "execute") {
      const now = new Date();
      for (const { row, outcome } of resolved) {
        await prisma.$transaction(async (tx) => {
          const current = await tx.sieAssociateRecord.findUnique({
            where: { id: row.sie_id },
            select: { category: { select: { code: true } } },
          });
          if (!current || !NON_VIGENTE.includes(current.category?.code ?? "")) {
            skippedConcurrent += 1;
            return;
          }
          await tx.sieAssociateRecord.update({
            where: { id: row.sie_id },
            data: {
              sourceType: outcome.targetCode,
              sourceDescription: outcome.targetName,
              categoryId: outcome.targetCategoryId,
              lastSyncedAt: now,
            },
          });
          applied += 1;
        });
      }
    }

    result.status = "OK";
    result.document_filter = documentFilter ? maskDocument(documentFilter) : null;
    result.target_records = rows.length;
    result.resolved = resolved.length;
    result.manual_review = review.length;
    result.skipped = skipped.length;
    result.by_transition = byTransition;
    result.sample = sample;
    if (review.length > 0) {
      result.manual_review_detail = review.slice(0, SAMPLE_SIZE).map(({ row, outcome }) => ({
        document: maskDocument(row.document_number),
        personId: row.person_id,
        from: row.current_category_code,
        reason: outcome.kind === "MANUAL_REVIEW" ? outcome.reason : "",
      }));
    }
    if (mode === "execute") {
      result.applied = applied;
      result.skipped_concurrent = skippedConcurrent;
    }
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    result.status = "FAILED";
    result.error = error instanceof Error ? error.message : String(error);
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

main();
