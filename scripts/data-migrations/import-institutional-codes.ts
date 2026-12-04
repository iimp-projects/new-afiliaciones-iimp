import "dotenv/config";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { assertExecutionTarget } from "../sie-execution-guard";
import {
  isInstitutionalCodeGenerationEnabled,
  isInternalCodeGenerationEnabled,
  isSieAssociateWriteEnabled,
} from "../../modules/afiliaciones/asociados/Services/InstitutionalAssociateCodeService";
import {
  applyImport,
  importPlanHash,
  planImport,
  readPackage,
  REQUIRED_SCHEMA_VERSION,
  verifyImportAuthorization,
  writeReport,
  type ImportAuthorization,
} from "./institutional-code-portability";

const PROJECT_ROOT = process.cwd();
const REPORT_DIR = path.join(PROJECT_ROOT, "reports", "institutional-code-portability");

type Mode = "preview" | "apply" | "verify";

function arg(name: string): string | null {
  const inline = process.argv.find((value) => value.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = process.argv.indexOf(name);
  if (index >= 0) return process.argv[index + 1] ?? null;
  const npmKey = `npm_config_${name.replace(/^--/, "").replace(/-/g, "_")}`;
  return process.env[npmKey] ?? null;
}

function hasFlag(name: string): boolean {
  if (process.argv.includes(name)) return true;
  const npmKey = `npm_config_${name.replace(/^--/, "").replace(/-/g, "_")}`;
  const value = (process.env[npmKey] ?? "").trim().toLowerCase();
  return value === "true" || value === "1";
}

function dbTarget(): { hostname: string; database: string; schema: string } {
  const parsed = new URL(process.env.DATABASE_URL ?? "");
  return {
    hostname: parsed.hostname,
    database: decodeURIComponent(parsed.pathname.replace(/^\//, "")),
    schema: parsed.searchParams.get("schema") ?? "public",
  };
}

function modeFromArgs(): Mode {
  if (hasFlag("--apply") || process.argv.includes("apply")) return "apply";
  if (hasFlag("--verify") || process.argv.includes("verify")) return "verify";
  if (hasFlag("--preview") || process.argv.includes("preview")) return "preview";
  return "preview";
}

function assertEnvironment(env: string): void {
  if (env === "prod") {
    assertExecutionTarget(["--environment", "prod"]);
  } else if (env === "qa") {
    assertExecutionTarget(["--environment", "qa"]);
  } else if (env === "local" || env === "test") {
    assertExecutionTarget(process.argv);
    if (env === "test") {
      const target = dbTarget();
      if (!/test/i.test(target.database) && !/test/i.test(target.schema)) {
        throw new Error("REFUSE_ENVIRONMENT_MISMATCH: --env=test requiere una base o esquema de prueba.");
      }
    }
  } else {
    throw new Error(`REFUSE_UNKNOWN_ENV: ${env}`);
  }
}

async function assertProductionTarget(env: string): Promise<void> {
  if (env !== "prod") return;
  const rdsId = arg("--expect-instance-id")?.trim();
  if (!rdsId) throw new Error("REFUSE_PROD_RDS_ID: APPLY/PREVIEW productivo requiere --expect-instance-id con el identificador RDS.");
  const expectedEndpoint = process.env.INSTITUTIONAL_IMPORT_PROD_RDS_ENDPOINT?.trim();
  if (!expectedEndpoint) throw new Error("REFUSE_PROD_RDS_ENDPOINT: falta INSTITUTIONAL_IMPORT_PROD_RDS_ENDPOINT.");
  if (dbTarget().database !== "afiliaciones") throw new Error("REFUSE_PROD_DATABASE: la base destino debe ser afiliaciones.");
  const region = process.env.AWS_DEFAULT_REGION ?? process.env.AWS_REGION ?? "us-east-2";
  let info: { Endpoint?: string; DbName?: string | null; Status?: string };
  try {
    const raw = execFileSync("aws", [
      "rds",
      "describe-db-instances",
      "--region",
      region,
      "--db-instance-identifier",
      rdsId,
      "--query",
      "DBInstances[0].{Endpoint:Endpoint.Address,DbName:DBName,Status:DBInstanceStatus}",
      "--output",
      "json",
    ], { encoding: "utf8" });
    info = JSON.parse(raw) as typeof info;
  } catch {
    throw new Error("REFUSE_PROD_RDS_IDENTITY: no se pudo verificar la instancia RDS productiva.");
  }
  if (info.Status !== "available" || info.DbName !== "afiliaciones" || info.Endpoint !== expectedEndpoint) {
    throw new Error("REFUSE_PROD_RDS_IDENTITY: RDS, base o endpoint no coinciden con el destino autorizado.");
  }
}

function assertInsideRepository(filePath: string): void {
  const relative = path.relative(PROJECT_ROOT, path.resolve(filePath));
  if (relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))) {
    throw new Error("La autorización firmada debe estar fuera del repositorio.");
  }
}

function assertRemoteAuthorization(input: {
  env: string;
  apply: boolean;
  packagePath: string;
  packageId: string;
  payloadChecksum: string;
  plan: Awaited<ReturnType<typeof planImport>>;
  actorUserId: number | null;
}): string | null {
  if (input.env !== "qa" && input.env !== "prod") return null;
  if (process.env.INSTITUTIONAL_IMPORT_REMOTE_AUTHORIZED !== "true") {
    throw new Error("REFUSE_REMOTE: falta INSTITUTIONAL_IMPORT_REMOTE_AUTHORIZED=true.");
  }
  if (!input.apply) return null;
  const authFile = arg("--authorization-file");
  if (!authFile) throw new Error("REFUSE_REMOTE: falta --authorization-file para APPLY.");
  assertInsideRepository(authFile);
  const secret = process.env.INSTITUTIONAL_IMPORT_AUTHORIZATION_SECRET ?? "";
  if (secret.length < 32) throw new Error("REFUSE_REMOTE: falta INSTITUTIONAL_IMPORT_AUTHORIZATION_SECRET (>=32).");
  const expectedDb = arg("--expect-db");
  if (!expectedDb || expectedDb !== dbTarget().database) throw new Error("REFUSE_REMOTE: --expect-db no coincide con la base destino.");
  const instanceId = arg("--expect-instance-id");
  if (!instanceId) throw new Error("REFUSE_REMOTE: falta --expect-instance-id.");
  const awsAccountId = (input.env === "qa"
    ? process.env.INSTITUTIONAL_IMPORT_QA_AWS_ACCOUNT
    : process.env.INSTITUTIONAL_IMPORT_PROD_AWS_ACCOUNT) ?? "";
  if (!awsAccountId) throw new Error(`REFUSE_REMOTE: falta la cuenta AWS esperada para ${input.env}.`);
  if (input.actorUserId == null) throw new Error("REFUSE_REMOTE: falta actor autorizado.");
  if (!hasFlag("--backup-verified")) throw new Error("REFUSE_REMOTE: falta --backup-verified.");
  if (input.env === "prod" && !arg("--backup-id")) throw new Error("REFUSE_REMOTE: falta --backup-id productivo.");
  const fileSha256 = createHash("sha256").update(fs.readFileSync(input.packagePath)).digest("hex");
  const authorization = JSON.parse(fs.readFileSync(authFile, "utf8")) as ImportAuthorization;
  const verified = verifyImportAuthorization(
    authorization,
    {
      environment: input.env,
      awsAccountId,
      instanceId,
      hostname: dbTarget().hostname,
      database: dbTarget().database,
      packageId: input.packageId,
      payloadChecksum: input.payloadChecksum,
      fileSha256,
      planHash: importPlanHash(input.plan),
      actorUserId: input.actorUserId,
    },
    secret,
  );
  return verified.authorizationId;
}

async function assertSchemaAndFlags(prisma: PrismaClient): Promise<void> {
  const migrationsTable = await prisma.$queryRaw<Array<{ exists: boolean }>>`
    SELECT to_regclass('_prisma_migrations') IS NOT NULL AS exists
  `;
  let applied = false;
  if (migrationsTable[0]?.exists) {
    const migration = await prisma.$queryRaw<Array<{ migration_name: string }>>`
      SELECT migration_name FROM _prisma_migrations
      WHERE migration_name = ${REQUIRED_SCHEMA_VERSION} AND finished_at IS NOT NULL
      LIMIT 1
    `;
    applied = migration.length > 0;
  }
  if (!applied) {
    const schema = await prisma.$queryRaw<Array<{ table_exists: boolean; origin_exists: boolean }>>`
      SELECT to_regclass('institutional_code_sequences') IS NOT NULL AS table_exists,
             EXISTS (
               SELECT 1 FROM information_schema.columns
               WHERE table_schema = current_schema()
                 AND table_name = 'sie_associate_records'
                 AND column_name = 'origin'
             ) AS origin_exists
    `;
    applied = Boolean(schema[0]?.table_exists && schema[0]?.origin_exists);
  }
  if (!applied) throw new Error(`REFUSE_SCHEMA: falta aplicar ${REQUIRED_SCHEMA_VERSION}.`);
  if (isInstitutionalCodeGenerationEnabled() || isInternalCodeGenerationEnabled() || isSieAssociateWriteEnabled()) {
    throw new Error("REFUSE_GENERATORS: los generadores deben permanecer deshabilitados.");
  }
}

async function assertActor(prisma: PrismaClient, apply: boolean): Promise<number | null> {
  const raw = arg("--actor-user-id");
  if (!apply && raw == null) return null;
  const actorUserId = raw == null ? NaN : Number(raw);
  if (!Number.isInteger(actorUserId) || actorUserId < 1) throw new Error("APPLY requiere --actor-user-id válido.");
  const user = await prisma.user.findUnique({ where: { id: actorUserId }, select: { id: true, status: true } });
  if (!user || user.status !== "ACTIVE") throw new Error("REFUSE_ACTOR: usuario responsable inexistente o inactivo.");
  return user.id;
}

function summary(plan: Awaited<ReturnType<typeof planImport>>) {
  return {
    counts: plan.counts,
    applicable: plan.applicable,
    exceptions: plan.exceptions,
    safeToApply: plan.safeToApply,
    planHash: importPlanHash(plan),
    exceptionCodes: plan.decisions
      .filter((decision) => !decision.safeToApply && ["SPECIAL_CODE", "AMBIGUOUS_DOCUMENT", "UNSUPPORTED_DOCUMENT", "IDENTITY_CONFLICT", "PERSON_NOT_FOUND", "REVIEW_REQUIRED"].includes(decision.classification))
      .map((decision) => ({ code: decision.code, classification: decision.classification, reason: decision.reason }))
      .slice(0, 200),
  };
}

function assertKnownArgs(): void {
  const allowed = new Set([
    "--file",
    "--env",
    "--preview",
    "--apply",
    "--verify",
    "--confirm",
    "--actor-user-id",
    "--expect-db",
    "--expect-instance-id",
    "--backup-verified",
    "--backup-id",
    "--authorization-file",
  ]);
  for (const value of process.argv.slice(2)) {
    if (value.startsWith("--") && !allowed.has(value.split("=")[0])) {
      throw new Error(`REFUSE_UNKNOWN_ARGUMENT: ${value.split("=")[0]}`);
    }
  }
}

async function main(): Promise<void> {
  assertKnownArgs();
  const file = arg("--file");
  if (!file) throw new Error("Falta --file <paquete.json>.");
  const env = (arg("--env") ?? "local").toLowerCase();
  const mode = modeFromArgs();
  if (env === "prod") {
    const rdsId = arg("--expect-instance-id")?.trim();
    if (!rdsId) throw new Error("PROD requiere --expect-instance-id con el identificador RDS.");
    process.env.INSTITUTIONAL_IMPORT_PROD_RDS_ID = rdsId;
  }
  assertEnvironment(env);
  await assertProductionTarget(env);
  if (mode === "apply" && env !== "qa" && !hasFlag("--confirm")) {
    throw new Error("APPLY requiere --confirm en LOCAL/TEST/PROD.");
  }

  const packagePath = path.resolve(file);
  const pkg = readPackage(packagePath);
  const fileSha256 = createHash("sha256").update(fs.readFileSync(packagePath)).digest("hex");
  const prisma = new PrismaClient();
  try {
    await assertSchemaAndFlags(prisma);
    const actorUserId = await assertActor(prisma, mode === "apply");
    const runId = new Date().toISOString().replace(/[:.]/g, "-");
    const plan = await planImport(prisma, pkg.payload);
    const authorizationId = assertRemoteAuthorization({
      env,
      apply: mode === "apply",
      packagePath,
      packageId: pkg.manifest.packageId,
      payloadChecksum: pkg.manifest.checksum,
      plan,
      actorUserId,
    });

    let finalPlan = plan;
    if (mode === "apply" && (env === "qa" || env === "prod")) {
      finalPlan = await planImport(prisma, pkg.payload);
      if (importPlanHash(finalPlan) !== importPlanHash(plan)) {
        throw new Error("REFUSE_AUTHORIZATION: los registros cambiaron desde el PREVIEW; ejecute un nuevo PREVIEW.");
      }
    }

    const baseReport = {
      runId,
      packageId: pkg.manifest.packageId,
      checksum: pkg.manifest.checksum,
      fileSha256,
      authorizationId,
      backupId: arg("--backup-id"),
      environment: env,
      mode,
      actorUserId,
      target: dbTarget(),
      source: {
        environment: pkg.payload.sourceEnvironment,
        institutional: pkg.payload.sourceInstitutional,
        apiExtractionDate: pkg.payload.apiExtractionDate,
        maxCode: pkg.manifest.maxCode,
      },
      plan: summary(plan),
    };

    if (mode !== "apply") {
      const reportPath = writeReport(REPORT_DIR, `${mode}-${pkg.manifest.packageId}-${env}-${runId}.json`, baseReport);
      console.log(JSON.stringify({ ...baseReport, reportPath }, null, 2));
      return;
    }

    if (authorizationId) {
      await prisma.auditLog.create({
        data: {
          traceId: runId,
          userId: actorUserId,
          action: "INSTITUTIONAL_CODE_IMPORT_APPLY_AUTHORIZED",
          entity: "InstitutionalCodePackage",
          entityId: pkg.manifest.packageId,
          newValues: {
            authorizationId,
            backupId: arg("--backup-id"),
            environment: env,
            database: dbTarget().database,
            checksum: pkg.manifest.checksum,
            fileSha256,
            planHash: importPlanHash(finalPlan),
            actorUserId,
          },
        },
      });
    }

    const checkpointPath = path.join(REPORT_DIR, `checkpoint-${runId}.json`);
    const applyResult = await applyImport(prisma, finalPlan, {
      packageId: pkg.manifest.packageId,
      checksum: pkg.manifest.checksum,
      environment: env,
      actorUserId: actorUserId as number,
      runId,
      onProgress: (processed, total) => {
        fs.writeFileSync(checkpointPath, JSON.stringify({ runId, packageId: pkg.manifest.packageId, processed, total }, null, 2));
      },
    });
    const afterPlan = await planImport(prisma, pkg.payload);
    const report = {
      ...baseReport,
      apply: applyResult,
      checkpointPath,
      after: summary(afterPlan),
      idempotent: afterPlan.safeToApply === 0,
    };
    const reportPath = writeReport(REPORT_DIR, `apply-${pkg.manifest.packageId}-${env}-${runId}.json`, report);
    console.log(JSON.stringify({ ...report, reportPath }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => { console.error(error); process.exit(1); });

