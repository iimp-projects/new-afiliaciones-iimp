import "dotenv/config";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  readPackage,
  signImportAuthorization,
  type ImportAuthorization,
} from "./institutional-code-portability";

const PROJECT_ROOT = process.cwd();
const DEFAULT_OUT_DIR = path.join(process.env.TEMP ?? "C:\\Users\\maxic\\AppData\\Local\\Temp", "opencode", "institutional-authorizations");

function arg(name: string): string | null {
  const inline = process.argv.find((value) => value.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = process.argv.indexOf(name);
  if (index >= 0) return process.argv[index + 1] ?? null;
  const npmKey = `npm_config_${name.replace(/^--/, "").replace(/-/g, "_")}`;
  return process.env[npmKey] ?? null;
}

function required(name: string): string {
  const value = arg(name)?.trim();
  if (!value) throw new Error(`Falta ${name}.`);
  return value;
}

function assertOutsideRepository(outPath: string): void {
  const absolute = path.resolve(outPath);
  const relative = path.relative(PROJECT_ROOT, absolute);
  if (relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))) {
    throw new Error("La autorización debe guardarse fuera del repositorio.");
  }
}

function main(): void {
  const packagePath = required("--package");
  const previewPath = required("--preview");
  const environment = required("--env").toLowerCase();
  if (!["qa", "prod"].includes(environment)) throw new Error("REFUSE_ENV: ambiente no soportado para autorización firmada.");
  const awsAccountId = required("--aws-account-id");
  const instanceId = required("--instance-id");
  const hostname = required("--hostname");
  const database = required("--database");
  const actorUserId = Number(required("--actor-user-id"));
  const approvedBy = required("--approved-by");
  const outPath = path.resolve(arg("--out") ?? path.join(DEFAULT_OUT_DIR, `institutional-authorization-${Date.now()}.json`));
  assertOutsideRepository(outPath);
  if (!Number.isInteger(actorUserId) || actorUserId < 1) throw new Error("--actor-user-id inválido.");

  const pkg = readPackage(path.resolve(packagePath));
  const fileSha256 = createHash("sha256").update(fs.readFileSync(path.resolve(packagePath))).digest("hex");
  const preview = JSON.parse(fs.readFileSync(path.resolve(previewPath), "utf8")) as {
    runId?: string;
    packageId?: string;
    checksum?: string;
    target?: { hostname?: string; database?: string };
    plan?: { planHash?: string; safeToApply?: number };
  };
  if (preview.packageId !== pkg.manifest.packageId) throw new Error("PREVIEW no corresponde al paquete.");
  if (preview.checksum !== pkg.manifest.checksum) throw new Error("PREVIEW no corresponde al checksum.");
  if (preview.target?.hostname !== hostname) throw new Error("PREVIEW no corresponde al hostname.");
  if (preview.target?.database !== database) throw new Error("PREVIEW no corresponde a la base.");
  if (!preview.plan?.planHash) throw new Error("PREVIEW no contiene planHash.");
  if (!preview.runId) throw new Error("PREVIEW no contiene runId.");

  const expiresMinutes = Number(arg("--expires-minutes") ?? "30");
  if (!Number.isFinite(expiresMinutes) || expiresMinutes < 1 || expiresMinutes > 240) {
    throw new Error("--expires-minutes debe estar entre 1 y 240.");
  }
  const secret = process.env.INSTITUTIONAL_IMPORT_AUTHORIZATION_SECRET ?? "";
  if (secret.length < 32) throw new Error("INSTITUTIONAL_IMPORT_AUTHORIZATION_SECRET debe tener al menos 32 caracteres.");

  const now = new Date();
  const payload: Omit<ImportAuthorization, "signature"> = {
    version: 1,
    authorizationId: randomUUID(),
    environment,
    awsAccountId,
    instanceId,
    hostname,
    database,
    packageId: pkg.manifest.packageId,
    payloadChecksum: pkg.manifest.checksum,
    fileSha256,
    planHash: preview.plan.planHash,
    previewRunId: preview.runId,
    actorUserId,
    approvedBy,
    approvedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + expiresMinutes * 60_000).toISOString(),
  };
  const authorization: ImportAuthorization = {
    ...payload,
    signature: signImportAuthorization(payload, secret),
  };
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(authorization, null, 2), { mode: 0o600 });
  console.log(JSON.stringify({
    authorized: true,
    authorizationId: authorization.authorizationId,
    packageId: authorization.packageId,
    payloadChecksum: authorization.payloadChecksum,
    fileSha256: authorization.fileSha256,
    planHash: authorization.planHash,
    previewRunId: authorization.previewRunId,
    environment: authorization.environment,
    instanceId: authorization.instanceId,
    database: authorization.database,
    actorUserId: authorization.actorUserId,
    approvedBy: authorization.approvedBy,
    expiresAt: authorization.expiresAt,
    authorizationFile: outPath,
    note: "Firma HMAC-SHA256; el secreto no se imprime.",
  }, null, 2));
}

main();
