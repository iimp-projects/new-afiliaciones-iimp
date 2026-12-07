import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { promisify } from "node:util";
import type { LegacyTariffRow } from "../Models/QuotaTariff";

const execFileAsync = promisify(execFile);

export type QuotaTariffSource = {
  fetchLegacyTariffs(): Promise<LegacyTariffRow[]>;
  countQuotasByYear?(year: number): Promise<number>;
};

export class QuotaTariffSourceError extends Error {
  public constructor(message: string, public readonly code: "SIE_SOURCE_NOT_CONFIGURED" | "SIE_SOURCE_UNAVAILABLE" | "SIE_SOURCE_INVALID") {
    super(message);
    this.name = "QuotaTariffSourceError";
  }
}

type ConnectionConfig = {
  host: string;
  port: string;
  database: string;
  user: string;
  password: string;
  sqlcmdPath: string;
};

function connectionConfig(env: NodeJS.ProcessEnv = process.env): ConnectionConfig {
  const host = env.SIE_SQLSERVER_HOST?.trim();
  const user = env.SIE_SQLSERVER_USER?.trim();
  const password = env.SIE_SQLSERVER_PASSWORD;
  if (!host || !user || !password) {
    throw new QuotaTariffSourceError(
      "La fuente ABTSO10 no está configurada. Defina SIE_SQLSERVER_HOST, SIE_SQLSERVER_USER y SIE_SQLSERVER_PASSWORD en el entorno local.",
      "SIE_SOURCE_NOT_CONFIGURED",
    );
  }
  const configuredPath = env.SIE_SQLCMD_PATH?.trim();
  // La ruta se construye en runtime para que Turbopack no intente resolverla
  // como un módulo/asset estático durante el build.
  const programFiles = env.ProgramFiles ?? env.PROGRAMFILES;
  const knownPath = programFiles
    ? `${programFiles}\\Microsoft SQL Server\\Client SDK\\ODBC\\180\\Tools\\Binn\\SQLCMD.EXE`
    : null;
  const sqlcmdPath = configuredPath || (knownPath && existsSync(knownPath) ? knownPath : "sqlcmd");
  return {
    host,
    port: env.SIE_SQLSERVER_PORT?.trim() || "1435",
    database: env.SIE_SQLSERVER_DATABASE?.trim() || "siemax3",
    user,
    password,
    sqlcmdPath,
  };
}

function clean(value: string | undefined): string | null {
  if (value == null) return null;
  const trimmed = value.trim();
  return trimmed === "" || trimmed.toUpperCase() === "NULL" ? null : trimmed;
}

function parseRows(stdout: string): LegacyTariffRow[] {
  const rows: LegacyTariffRow[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("Sqlcmd:")) continue;
    const parts = line.split("|").map((part) => part.trim());
    if (parts.length < 9) continue;
    const yearValue = clean(parts[0]);
    const year = yearValue == null ? null : Number(yearValue);
    if (year != null && !Number.isFinite(year)) continue;
    rows.push({
      year: year != null && Number.isInteger(year) ? year : null,
      amountActivo: clean(parts[1]),
      currencyActivo: clean(parts[2]),
      amountColaborador: clean(parts[3]),
      currencyColaborador: clean(parts[4]),
      amountEstudiante: clean(parts[5]),
      currencyEstudiante: clean(parts[6]),
      amountEg: clean(parts[7]),
      currencyEg: clean(parts[8]),
    });
  }
  return rows;
}

export class SieSqlServerTariffSource implements QuotaTariffSource {
  public constructor(
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly timeoutMs = 30_000,
  ) {}

  public async fetchLegacyTariffs(): Promise<LegacyTariffRow[]> {
    const query = `SET NOCOUNT ON;
SELECT
  TarAnno,
  CASE WHEN TarMontAct IS NULL THEN 'NULL' ELSE CONVERT(varchar(40), CAST(TarMontAct AS decimal(18,4))) END,
  CASE WHEN TarMonAct IS NULL THEN 'NULL' ELSE RTRIM(TarMonAct) END,
  CASE WHEN TarMontCol IS NULL THEN 'NULL' ELSE CONVERT(varchar(40), CAST(TarMontCol AS decimal(18,4))) END,
  CASE WHEN TarMonCol IS NULL THEN 'NULL' ELSE RTRIM(TarMonCol) END,
  CASE WHEN TarMontEst IS NULL THEN 'NULL' ELSE CONVERT(varchar(40), CAST(TarMontEst AS decimal(18,4))) END,
  CASE WHEN TarMonEst IS NULL THEN 'NULL' ELSE RTRIM(TarMonEst) END,
  CASE WHEN TarMontEG IS NULL THEN 'NULL' ELSE CONVERT(varchar(40), CAST(TarMontEG AS decimal(18,4))) END,
  CASE WHEN TarMonEG IS NULL THEN 'NULL' ELSE RTRIM(TarMonEG) END
FROM dbo.ABTSO10
ORDER BY TarAnno;`;
    const stdout = await this.run(query);
    return parseRows(stdout);
  }

  public async countQuotasByYear(year: number): Promise<number> {
    if (!Number.isSafeInteger(year) || year < 1900 || year > 2100) {
      throw new QuotaTariffSourceError("Año inválido para consultar cuotas en SIE.", "SIE_SOURCE_INVALID");
    }
    const stdout = await this.run(`SET NOCOUNT ON; SELECT COUNT(*) FROM dbo.AMSOC30 WHERE OrgCod = '001' AND SocPagTip = 'C' AND SocPagAni = ${year};`);
    const parsed = Number(clean(stdout.trim()) ?? "0");
    return Number.isFinite(parsed) ? parsed : 0;
  }

  private async run(query: string): Promise<string> {
    const config = connectionConfig(this.env);
    const args = [
      "-S", `${config.host},${config.port}`,
      "-U", config.user,
      "-d", config.database,
      "-C",
      "-l", "10",
      "-t", "30",
      "-h", "-1",
      "-W",
      "-s", "|",
      "-Q", query,
    ];
    try {
      const { stdout, stderr } = await execFileAsync(config.sqlcmdPath, args, {
        timeout: this.timeoutMs,
        windowsHide: true,
        maxBuffer: 10 * 1024 * 1024,
        env: { ...this.env, SQLCMDPASSWORD: config.password },
      });
      if (stderr && stderr.trim()) {
        const message = stderr.trim();
        if (!/rows affected/i.test(message)) {
          throw new QuotaTariffSourceError(`No se pudo leer ABTSO10: ${message}`, "SIE_SOURCE_UNAVAILABLE");
        }
      }
      return stdout;
    } catch (error) {
      if (error instanceof QuotaTariffSourceError) throw error;
      const detail = error instanceof Error ? error.message : "error desconocido";
      throw new QuotaTariffSourceError(`No se pudo conectar a la fuente ABTSO10 local: ${detail}`, "SIE_SOURCE_UNAVAILABLE");
    }
  }
}
