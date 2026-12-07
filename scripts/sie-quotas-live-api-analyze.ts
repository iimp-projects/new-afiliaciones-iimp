import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DIR = join(process.cwd(), "reports", "sie-quotas-live-api-full-migration-05");

function readJson<T>(file: string): T | null {
  const p = join(DIR, file);
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) as T : null;
}
function writeJson(file: string, value: unknown): void {
  writeFileSync(join(DIR, file), JSON.stringify(value, null, 2), "utf8");
}

type ResultRow = { docHash: string; codes: string[]; personId: number | null; liveCount?: number; localCount?: number; error?: string; counts?: Record<string, number>; liveStatus?: boolean; ms?: number };
type ManifestRow = { category: string; personId: number | null; existingId?: number; concept?: string; year?: number; number?: number | null; reason?: string; code?: string };

function main(): void {
  const summary = readJson<Record<string, unknown>>("live-preview-summary.json") ?? {};
  const universe = readJson<Record<string, unknown>>("live-universe.json") ?? {};
  const results = readFileSync(join(DIR, "live-results.jsonl"), "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l) as ResultRow);
  const manifest = readFileSync(join(DIR, "live-manifest.jsonl"), "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l) as ManifestRow);

  const errorTypes: Record<string, number> = {};
  const errorDocs: Array<{ docHash: string; codes: string[]; personId: number | null; error: string }> = [];
  for (const r of results) {
    if (!r.error) continue;
    errorTypes[r.error] = (errorTypes[r.error] ?? 0) + 1;
    if (errorDocs.length < 500) errorDocs.push({ docHash: r.docHash, codes: r.codes, personId: r.personId, error: r.error });
  }
  const noAsociado = results.filter((r) => r.liveStatus === false).length;
  const emptyOk = results.filter((r) => r.liveStatus === true && (r.liveCount ?? 0) === 0).length;
  const withQuotas = results.filter((r) => (r.liveCount ?? 0) > 0).length;
  const localRowsProcessed = results.reduce((acc, r) => acc + (r.localCount ?? 0), 0);
  const localRowsInErrorDocs = results.filter((r) => r.error).reduce((acc, r) => acc + (r.localCount ?? 0), 0);
  const localOnly = manifest.filter((m) => m.category === "REQUIRES_REVIEW");
  const legacyUnconfirmed = localOnly.filter((m) => m.existingId != null).length;

  const byCategory: Record<string, number> = {};
  for (const m of manifest) byCategory[m.category] = (byCategory[m.category] ?? 0) + 1;

  const errorSummary = {
    generatedAt: new Date().toISOString(),
    totalDocuments: results.length,
    errorDocuments: errorDocs.length,
    byType: errorTypes,
    noAsociado,
    emptyOk,
    note: "Los documentos con error NO se consideran 'sin cuotas'. Su historial es desconocido en esta corrida.",
    samples: errorDocs.slice(0, 200),
  };
  writeJson("live-error-summary.json", errorSummary);

  const fieldCoverage = {
    generatedAt: new Date().toISOString(),
    operationalEndpoints: {
      login: "POST /auth/login",
      padron: "POST /ventas/asociados/lista",
      quotaHistory: "GET /asociados/estado?tipo_documento&num_documento",
      codeBasedV1: "GET /integraciones/afi/cuotas-socios/asociados/{socCod}/estado -> HTTP 404 en PROD",
      codeBasedV2: "GET /integraciones/afi/v2/cuotas-socios/asociados/{socCod}/estado -> HTTP 404 en PROD",
      write: "POST /asociados (no usado)",
    },
    liveQuotaFields: ["concepto", "numero", "monto", "moneda", "anno", "tipo", "estadoContable", "fechaPago", "fechaInicio", "fechaFin", "docGSer", "docGNro"],
    missingForFullMigration: [
      "OrgCod", "SocCod", "SocPagIte", "legacyKey original",
      "importeAbonado", "saldoPendiente", "estadoFinanciero",
      "documentoFecha", "tipoDocumento del comprobante",
      "periodoInicio/Fin cuando estadoContable=Pendiente",
      "serviceReferences",
      "endpoint por SocCod (histórico multi-código)",
    ],
    canEnumerateAllCodes: "Parcial: la lista devuelve 11.829 códigos/11.242 documentos, pero /asociados/estado resuelve un solo SocCod por documento.",
    canVerifyLegacyKey: "Solo por identidad natural (persona+concepto+año+número). SocPagIte no es verificable desde esta API.",
    canMigratePaidBalance: false,
    canMigrateFullQuotaHistory: "Parcial: historial del código resuelto por documento; no cubre códigos históricos multi-código ni 429 documentos con error.",
  };
  writeJson("live-field-coverage.json", fieldCoverage);

  const reconciliation = {
    generatedAt: new Date().toISOString(),
    api: summary.api ?? "PRODUCCION",
    asOf: new Date().toISOString(),
    universe,
    processed: {
      documents: results.length,
      withQuotas,
      noAsociado,
      emptyOk,
      errorDocuments: errorDocs.length,
      localRowsProcessed,
      localRowsInErrorDocs,
    },
    live: {
      totalQuotas: summary.liveQuotas ?? null,
      amountByCurrency: summary.liveAmountByCurrency ?? null,
      byYear: summary.byYear ?? null,
      byCurrency: summary.byCurrency ?? null,
      byEstado: summary.byEstado ?? null,
    },
    classification: summary.counts ?? null,
    manifestNonMatchItems: manifest.length,
    manifestByCategory: byCategory,
    legacyKeyValidation: {
      confirmedByNaturalIdentity: (summary.legacyKeyValidation as { confirmedByNaturalIdentity?: number } | undefined)?.confirmedByNaturalIdentity ?? null,
      unconfirmed: (summary.legacyKeyValidation as { unconfirmed?: number } | undefined)?.unconfirmed ?? null,
      localOnlyRows: localOnly.length,
      note: "confirmado = la obligación existe en la API viva con la misma identidad natural; SocPagIte y el código original NO quedan verificados.",
    },
    gaps: {
      errorDocuments: errorDocs.length,
      localOnlyRows: localOnly.length,
      historicalCodesNotReturnedByDocumentEndpoint: "586 códigos multi-código sin cuota local (fase 02/03); no consultables por SocCod en PROD (v1/v2 404).",
      codeBasedEndpointAvailable: false,
      paidBalanceAvailable: false,
    },
  };
  writeJson("live-reconciliation.json", reconciliation);

  if (existsSync(join(DIR, "live-api-sample.log"))) {
    try {
      const sample = JSON.parse(readFileSync(join(DIR, "live-api-sample.log"), "utf8")) as unknown;
      writeJson("live-directed-validation.json", sample);
    } catch { /* log may contain non-JSON prefix */ }
  }

  console.log(JSON.stringify({ status: "ANALYSIS_OK", errorDocuments: errorDocs.length, byType: errorTypes, withQuotas, noAsociado, emptyOk, localRowsProcessed, localRowsInErrorDocs, manifestByCategory: byCategory }, null, 2));
}

main();
