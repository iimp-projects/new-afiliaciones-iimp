/**
 * Precheck: cálculo de conteos reales desde el source, reconciliación documental,
 * detección de drift respecto del baseline y validación del target (schema y
 * catálogos obligatorios). No escribe nada.
 */

import type { LegacySource } from "./source";
import { categorizeDocuments } from "./documents";
import type { DocumentReconciliation } from "./reconciliation";
import type { MigrationBaseline } from "./baseline";
import type { AuthInventory } from "./users";

export interface SourceCounts {
  appFicha: number;
  distinctFichaKeys: number;
  emptyFichas: number;
  users: number;
  agents: number;
}

export interface TargetCheck {
  database: string;
  schemaCompatible: boolean;
  requiredCatalogs: Array<{ catalog: string; present: boolean }>;
  ok: boolean;
}

export interface PrecheckReport {
  sourceCounts: SourceCounts;
  documentReconciliation: DocumentReconciliation;
  baseline: MigrationBaseline;
  drift: {
    appFicha: boolean;
    distinctFichaKeys: boolean;
    emptyFichas: boolean;
    s3Objects: boolean;
  };
  baselineDrift: boolean;
  target: TargetCheck;
  auth: AuthInventory;
}

export async function runPrecheck(
  source: LegacySource,
  s3Keys: ReadonlySet<string>,
  s3TotalBytes: number,
  baseline: MigrationBaseline,
  target: TargetCheck,
  auth: AuthInventory,
): Promise<PrecheckReport> {
  const [appFicha, distinctFichaKeys, emptyFichas, users, agents, references] = await Promise.all([
    source.countFichas(),
    source.countDistinctFichaKeys(),
    source.countEmptyFichas(),
    source.countUsers(),
    source.countAgents(),
    source.fetchDistinctDocumentReferences(),
  ]);

  const documentReconciliation = categorizeDocuments({ references, s3Keys });

  const drift = {
    appFicha: appFicha !== baseline.appFicha,
    distinctFichaKeys: distinctFichaKeys !== baseline.distinctFichaKeys,
    emptyFichas: emptyFichas !== baseline.emptyFichas,
    s3Objects: s3Keys.size !== baseline.s3Objects,
  };

  return {
    sourceCounts: { appFicha, distinctFichaKeys, emptyFichas, users, agents },
    documentReconciliation,
    baseline: { ...baseline, s3TotalBytes },
    drift,
    baselineDrift: Object.values(drift).some(Boolean),
    target,
    auth,
  };
}
