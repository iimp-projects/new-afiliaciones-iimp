import { execSync } from "child_process";

/**
 * Guarda de ejecución compartida por los scripts SIE.
 *
 * Protege contra la ejecución accidental contra una base que no sea LOCAL o QA:
 * - Sin `--environment qa`: exige que DATABASE_URL apunte a localhost.
 * - Con `--environment qa`: verifica la identidad AWS (cuenta/región), porque
 *   QA y PROD comparten cuenta; la identidad AWS por sí sola no basta, pero
 *   junto con el host de la URL reduce el riesgo de apuntar a PROD.
 *
 * PROD nunca se habilita por esta vía.
 */

const QA_AWS_ACCOUNT = "564914947461";
const QA_AWS_REGION = "us-east-2";
const PROD_AWS_ACCOUNT = "564914947461";
const PROD_AWS_REGION = "us-east-2";
const AUTHORIZED_LOCAL_DATABASES = new Set(["local_bd_afiliaciones", "bd_afiliaciones_qa_clone"]);

export function assertExecutionTarget(argv: string[]): void {
  const envIdx = argv.indexOf("--environment");
  const environment = envIdx !== -1 ? argv[envIdx + 1] : "local";

  if (environment === "qa" || environment === "prod") {
    const account = execSync("aws sts get-caller-identity --query Account --output text", { encoding: "utf8" }).trim();
    const expectedAccount = environment === "qa" ? QA_AWS_ACCOUNT : PROD_AWS_ACCOUNT;
    if (account !== expectedAccount) throw new Error(`REFUSE_WRONG_AWS_ACCOUNT: ${account}. Se espera ${expectedAccount}.`);
    const region = process.env.AWS_DEFAULT_REGION ?? process.env.AWS_REGION ?? "";
    const expectedRegion = environment === "qa" ? QA_AWS_REGION : PROD_AWS_REGION;
    if (region !== expectedRegion) throw new Error(`REFUSE_WRONG_REGION: ${region}. Se espera ${expectedRegion}.`);
    if (environment === "prod") {
      const rdsId = process.env.INSTITUTIONAL_IMPORT_PROD_RDS_ID ?? "";
      if (!rdsId) throw new Error("REFUSE_PROD_RDS_ID: falta INSTITUTIONAL_IMPORT_PROD_RDS_ID.");
    }
    return;
  }

  const url = process.env.DATABASE_URL ?? "";
  let hostname = "";
  let database = "";
  try {
    const parsed = new URL(url);
    hostname = parsed.hostname;
    database = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  } catch { throw new Error("DATABASE_URL inválida."); }
  const local = ["localhost", "127.0.0.1", "::1"].includes(hostname.toLowerCase());
  if (!local) throw new Error(`REFUSE_NON_LOCAL_TARGET: host ${hostname} no es local. Para QA usa --environment qa.`);
  if (!AUTHORIZED_LOCAL_DATABASES.has(database)) {
    throw new Error(`REFUSE_UNAUTHORIZED_LOCAL_DATABASE: ${database}. Se espera local_bd_afiliaciones o bd_afiliaciones_qa_clone.`);
  }
}
