import "dotenv/config";
import { getDocumentAiConfig } from "../lib/config/env";
import { DocumentPrevalidationService } from "../modules/afiliaciones/document-validation/Services/DocumentPrevalidationService";
import { assertExecutionTarget } from "./sie-execution-guard";

function readOption(argv: string[], name: string): string | null {
  const prefix = `${name}=`;
  const match = argv.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : null;
}

function readLimit(argv: string[]): number {
  const raw = readOption(argv, "--limit");
  const value = raw ? Number(raw) : 20;
  if (!Number.isInteger(value) || value < 1 || value > 200) {
    throw new Error("--limit debe ser un entero entre 1 y 200.");
  }
  return value;
}

async function main(): Promise<void> {
  const argv = process.argv;
  const apply = argv.includes("--apply");
  const limit = readLimit(argv);
  const applicationIdFilter = readOption(argv, "--applicationId");
  assertExecutionTarget(argv);

  if (apply && process.env.DOCUMENT_AI_VALIDATION_ENABLED?.trim().toLowerCase() !== "true") {
    throw new Error("REFUSE_AI_DISABLED: DOCUMENT_AI_VALIDATION_ENABLED debe ser true para aplicar revalidaciones.");
  }

  const config = apply
    ? getDocumentAiConfig()
    : getDocumentAiConfig({ ...process.env, DOCUMENT_AI_VALIDATION_ENABLED: "false" });
  const service = new DocumentPrevalidationService(config);
  const candidates = await service.listRecoveryCandidates(limit);
  const filtered = applicationIdFilter
    ? candidates.filter((item) => String(item.applicationId) === applicationIdFilter)
    : candidates;

  if (!apply) {
    console.log(JSON.stringify({
      mode: "DRY_RUN",
      target: "LOCAL",
      limit,
      candidateCount: filtered.length,
      candidates: filtered.map((item) => ({
        applicationId: item.applicationId,
        prevalidationId: item.prevalidationId,
        result: item.result,
        promptVersion: item.promptVersion,
        extractionSchemaVersion: item.extractionSchemaVersion,
        rulesVersion: item.rulesVersion,
        analyzerMessage: item.analyzerMessage,
        analyzedAt: item.analyzedAt,
        createdAt: item.createdAt,
      })),
    }, null, 2));
    return;
  }

  const outcomes: Array<Record<string, unknown>> = [];
  for (const candidate of filtered) {
    try {
      const result = await service.revalidateStored({
        applicationId: candidate.applicationId,
        prevalidationId: candidate.prevalidationId,
        actorUserId: null,
        trigger: "RECOVERY_SCRIPT",
      });
      outcomes.push({
        applicationId: candidate.applicationId,
        previousPrevalidationId: candidate.prevalidationId,
        currentPrevalidationId: result.current.id,
        previousResult: result.previous.result,
        currentResult: result.current.result,
        resultChanged: result.resultChanged,
        reused: result.reused,
        changedRules: result.changedRules.map((rule) => `${rule.code}:${rule.previousStatus}->${rule.currentStatus}`),
        rulesVersion: result.current.rulesVersion,
        promptVersion: result.current.promptVersion,
        extractionSchemaVersion: result.current.extractionSchemaVersion,
      });
    } catch (error) {
      outcomes.push({
        applicationId: candidate.applicationId,
        previousPrevalidationId: candidate.prevalidationId,
        error: error instanceof Error ? error.message : "Error desconocido",
      });
    }
  }

  console.log(JSON.stringify({
    mode: "APPLY",
    target: "LOCAL",
    limit,
    candidateCount: filtered.length,
    outcomes,
  }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
