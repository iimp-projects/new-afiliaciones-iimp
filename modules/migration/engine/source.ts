/**
 * Acceso READ-ONLY y determinista a la base legacy.
 *
 * Toda lectura se ordena explícitamente (ORDER BY fichnro) para que el
 * resultado sea reproducible: mismo snapshot + mismo orden = misma salida.
 *
 * Usa un Pool para permitir consultas concurrentes (p. ej. en PRECHECK) sin la
 * limitación de un único Client de pg. Cada conexión se marca READ ONLY.
 */

import { Pool } from "pg";
import type { LegacyFicha, LegacyUserIdentity } from "../legacy/types";
import type { LegacyGeography } from "./catalog";

export interface LegacySource {
  countFichas(): Promise<number>;
  countDistinctFichaKeys(): Promise<number>;
  countEmptyFichas(): Promise<number>;
  countUsers(): Promise<number>;
  countAgents(): Promise<number>;
  /** Itera las fichas deduplicadas (regla fase3) en orden fichnro ASC, por lotes. */
  forEachDedupedFicha(onBatch: (rows: LegacyFicha[]) => Promise<void>, batchSize: number): Promise<void>;
  /**
   * Itera GRUPOS de fichas (mismo nrodoc + modalidad) en orden determinista.
   * Cada grupo es un array de fichas ordenadas por fichnro ASC; la canónica es
   * la última. Permite agregar documentos de todas las fichas del grupo.
   */
  forEachGroup(onGroup: (groups: LegacyFicha[][]) => Promise<void>, batchSize: number): Promise<void>;
  /** Identidades de `avst_user` (email + DNI) para detección de colisiones. Nunca incluye contraseñas. */
  fetchLegacyUserIdentities(): Promise<LegacyUserIdentity[]>;
  /** Nombres de archivo únicos referenciados por todas las fichas (7 columnas). */
  fetchDistinctDocumentReferences(): Promise<string[]>;
  fetchGeography(): Promise<LegacyGeography>;
  /** Filas ordenadas para el fingerprint determinista del snapshot. */
  fetchSnapshotFingerprintRows(): Promise<Array<{ fichnro: number; nrodoc: string | null; modalidad: string | null; estado: string | null; tipodoc: string | null; fechareg: string | null }>>;
  close(): Promise<void>;
}

const DEDUP_SQL = `
SELECT * FROM (
  SELECT f.* FROM app_ficha f
  INNER JOIN (
    SELECT nrodoc, modalidad, MAX(fichnro) AS mf
    FROM app_ficha
    WHERE nrodoc IS NOT NULL AND trim(nrodoc) <> ''
    GROUP BY nrodoc, modalidad
  ) u ON f.fichnro = u.mf
) d
WHERE d.fichnro > $1
ORDER BY d.fichnro ASC
LIMIT $2
`;

/** Configuración del Pool del source: READ ONLY fijado en la sesión (sin consultas concurrentes). */
export function readOnlyPoolConfig(connectionString: string, ssl: boolean | { rejectUnauthorized: boolean }) {
  return {
    connectionString,
    ssl,
    application_name: "migration-readonly",
    statement_timeout: 120000,
    // READ ONLY determinista: se fija en la sesión al conectarse, sin
    // consultas concurrentes sobre el mismo client (evita el warning de pg).
    options: "-c default_transaction_read_only=on",
    max: 4,
  };
}

export class PgLegacySource implements LegacySource {
  private pool: Pool;
  private readonly connectionString: string;

  constructor(connectionString: string) {
    this.connectionString = connectionString;
    this.pool = this.makePool({ rejectUnauthorized: false });
  }

  private makePool(ssl: boolean | { rejectUnauthorized: boolean }) {
    return new Pool(readOnlyPoolConfig(this.connectionString, ssl));
  }

  async connect(): Promise<void> {
    try {
      await this.pool.query("SELECT 1");
    } catch (error) {
      if (/SSL|self-signed|certificate/i.test(String((error as Error).message))) {
        await this.pool.end().catch(() => undefined);
        this.pool = this.makePool(false);
        await this.pool.query("SELECT 1");
      } else {
        throw error;
      }
    }
  }

  async countFichas(): Promise<number> {
    const r = await this.pool.query("SELECT count(*)::int AS n FROM app_ficha");
    return r.rows[0].n;
  }

  async countDistinctFichaKeys(): Promise<number> {
    const r = await this.pool.query(
      `SELECT count(*)::int AS n FROM (SELECT DISTINCT nrodoc, modalidad FROM app_ficha WHERE nrodoc IS NOT NULL AND trim(nrodoc) <> '') x`,
    );
    return r.rows[0].n;
  }

  async countEmptyFichas(): Promise<number> {
    const r = await this.pool.query(
      `SELECT count(*)::int AS n FROM app_ficha WHERE (nrodoc IS NULL OR trim(nrodoc) = '')`,
    );
    return r.rows[0].n;
  }

  async countUsers(): Promise<number> {
    const r = await this.pool.query("SELECT count(*)::int AS n FROM avst_user");
    return r.rows[0].n;
  }

  async countAgents(): Promise<number> {
    const r = await this.pool.query("SELECT count(*)::int AS n FROM avst_agent");
    return r.rows[0].n;
  }

  async forEachDedupedFicha(onBatch: (rows: LegacyFicha[]) => Promise<void>, batchSize: number): Promise<void> {
    let cursor = 0;
    for (;;) {
      const r = await this.pool.query(DEDUP_SQL, [cursor, batchSize]);
      const rows = r.rows as LegacyFicha[];
      if (rows.length === 0) return;
      await onBatch(rows);
      cursor = rows[rows.length - 1].fichnro;
      if (rows.length < batchSize) return;
    }
  }

  async forEachGroup(onGroup: (groups: LegacyFicha[][]) => Promise<void>, batchSize: number): Promise<void> {
    const r = await this.pool.query(
      `SELECT * FROM app_ficha WHERE nrodoc IS NOT NULL AND trim(nrodoc) <> '' ORDER BY nrodoc, modalidad, fichnro ASC`,
    );
    const rows = r.rows as LegacyFicha[];
    const groups: LegacyFicha[][] = [];
    let currentKey = "";
    let currentGroup: LegacyFicha[] = [];
    for (const row of rows) {
      const key = `${String(row.nrodoc).trim()}|${row.modalidad ?? ""}`;
      if (key !== currentKey) {
        if (currentGroup.length > 0) groups.push(currentGroup);
        currentGroup = [];
        currentKey = key;
      }
      currentGroup.push(row);
    }
    if (currentGroup.length > 0) groups.push(currentGroup);

    for (let i = 0; i < groups.length; i += batchSize) {
      await onGroup(groups.slice(i, i + batchSize));
    }
  }

  async fetchLegacyUserIdentities(): Promise<LegacyUserIdentity[]> {
    // Selección explícita de columnas: NUNCA incluye vusu_cla (contraseña).
    const r = await this.pool.query(
      `SELECT iusu_id, vusu_cor, vusu_nrodoc FROM avst_user ORDER BY iusu_id ASC`,
    );
    return r.rows.map((row) => ({
      iusuId: row.iusu_id,
      email: row.vusu_cor ? String(row.vusu_cor).trim() : null,
      documentNumber: row.vusu_nrodoc ? String(row.vusu_nrodoc).trim() : null,
    }));
  }

  async fetchDistinctDocumentReferences(): Promise<string[]> {
    const cols = ["fotoper", "documentoadj", "cv_documento", "declaracion_jurada", "carta", "comprobante", "voucher"];
    const union = cols.map((c) => `SELECT trim(${c}) AS v FROM app_ficha WHERE ${c} IS NOT NULL AND trim(${c}) <> ''`).join("\nUNION\n");
    const r = await this.pool.query(union);
    return r.rows.map((row) => String(row.v).trim());
  }

  async fetchGeography(): Promise<LegacyGeography> {
    const [countries, departments, provinces, districts] = await Promise.all([
      this.pool.query("SELECT idpais::text AS idpais, pais FROM app_pais"),
      this.pool.query("SELECT idpais::text AS idpais, dptocod::text AS dptocod, dpto FROM app_departamento"),
      this.pool.query("SELECT idpais::text AS idpais, dptocod::text AS dptocod, prvcod::text AS prvcod, prv FROM app_provincia"),
      this.pool.query("SELECT idpais::text AS idpais, dptocod::text AS dptocod, prvcod::text AS prvcod, discod::text AS discod, dis FROM app_distrito"),
    ]);
    return {
      countries: countries.rows,
      departments: departments.rows,
      provinces: provinces.rows,
      districts: districts.rows,
    };
  }

  async fetchSnapshotFingerprintRows(): Promise<Array<{ fichnro: number; nrodoc: string | null; modalidad: string | null; estado: string | null; tipodoc: string | null; fechareg: string | null }>> {
    const r = await this.pool.query(
      `SELECT fichnro, nrodoc, modalidad, estado, tipodoc, fechareg::text AS fechareg FROM app_ficha ORDER BY fichnro ASC`,
    );
    return r.rows.map((row) => ({
      fichnro: row.fichnro,
      nrodoc: row.nrodoc ? String(row.nrodoc) : null,
      modalidad: row.modalidad ? String(row.modalidad) : null,
      estado: row.estado ? String(row.estado) : null,
      tipodoc: row.tipodoc ? String(row.tipodoc) : null,
      fechareg: row.fechareg ? String(row.fechareg) : null,
    }));
  }

  async close(): Promise<void> {
    await this.pool.end().catch(() => undefined);
  }
}
