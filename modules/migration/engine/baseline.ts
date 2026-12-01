/**
 * Baseline de control del snapshot legacy conocido.
 *
 * IMPORTANTE: estos valores son REFERENCIA para detectar drift del source.
 * NO son reglas de transformación ni se usan para generar datos de migración.
 * El runner recalcula todos los conteos desde el source real en cada PRECHECK.
 *
 * NOTA DE DRIFT: el snapshot local `bdafiliacion` fue re-restaurado entre la
 * fase de análisis (FASE 0) y esta fase. Los valores actuales difieren de los
 * de FASE 0 (7794→7962 filas, 5239→5313 claves, 379→448 vacías). Se actualizó
 * el baseline a los valores vigentes y se documenta el drift.
 */

export interface MigrationBaseline {
  appFicha: number;
  distinctFichaKeys: number;
  emptyFichas: number;
  s3Objects: number;
  s3TotalBytes: number;
}

export const KNOWN_BASELINE: MigrationBaseline = {
  appFicha: 7962,
  distinctFichaKeys: 5313,
  emptyFichas: 448,
  s3Objects: 16552,
  s3TotalBytes: 7460103093,
};
