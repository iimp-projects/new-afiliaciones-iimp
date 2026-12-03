import "dotenv/config";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { assertExecutionTarget } from "../sie-execution-guard";
import {
  buildExportPackage,
  writePackage,
  writeReport,
  type InstitutionalPackage,
} from "./institutional-code-portability";

const PROJECT_ROOT = process.cwd();
const DEFAULT_OUT_DIR = path.join(process.env.TEMP ?? "C:\\Users\\maxic\\AppData\\Local\\Temp", "opencode", "institutional-codes");

function arg(name: string): string | null {
  const inline = process.argv.find((value) => value.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = process.argv.indexOf(name);
  if (index >= 0) return process.argv[index + 1] ?? null;
  const npmKey = `npm_config_${name.replace(/^--/, "").replace(/-/g, "_")}`;
  return process.env[npmKey] ?? null;
}

function defaultOutPath(): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return path.join(DEFAULT_OUT_DIR, `institutional-codes-v1-${stamp}.json`);
}

function assertOutsideRepository(outPath: string): void {
  const absolute = path.resolve(outPath);
  const relative = path.relative(PROJECT_ROOT, absolute);
  if (relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))) {
    throw new Error("El paquete contiene datos personales y debe guardarse fuera del repositorio.");
  }
}

function assertKnownArgs(): void {
  const allowed = new Set(["--out"]);
  for (const value of process.argv.slice(2)) {
    if (value.startsWith("--") && !allowed.has(value.split("=")[0])) {
      throw new Error(`REFUSE_UNKNOWN_ARGUMENT: ${value.split("=")[0]}`);
    }
  }
}

async function main(): Promise<void> {
  assertKnownArgs();
  assertExecutionTarget(process.argv);
  const outPath = path.resolve(arg("--out") ?? defaultOutPath());
  assertOutsideRepository(outPath);

  const prisma = new PrismaClient();
  try {
    const [records, persons] = await Promise.all([
      prisma.sieAssociateRecord.findMany({
        where: { provider: { in: ["SIE", "AFILIACIONES"] } },
        select: {
          externalCode: true,
          sourceDocumentType: true,
          documentNumber: true,
          personId: true,
          sourceType: true,
          sourceDescription: true,
          linkStatus: true,
          origin: true,
          provider: true,
          incorporationKey: true,
          organizationCode: true,
          createdAt: true,
          lastSyncedAt: true,
        },
        orderBy: { externalCode: "asc" },
      }),
      prisma.person.findMany({
        where: { deletedAt: null },
        select: { id: true, documentType: true, documentNumber: true },
      }),
    ]);

    const epeMapPath = path.join(
      PROJECT_ROOT,
      "reports",
      "sie-associate-conflict-reconciliation",
      "epe-map.json",
    );
    const epeMap = fs.existsSync(epeMapPath)
      ? (JSON.parse(fs.readFileSync(epeMapPath, "utf8")) as { map?: Record<string, { epe: string }> }).map
      : undefined;
    const extractionDates = records
      .map((record) => record.lastSyncedAt?.toISOString())
      .filter((value): value is string => Boolean(value))
      .sort();
    const pkg: InstitutionalPackage = buildExportPackage({
      records,
      persons,
      epeMap,
      sourceEnvironment: "LOCAL",
      apiExtractionDate: extractionDates.length ? extractionDates[extractionDates.length - 1] : null,
    });
    const files = writePackage(pkg, outPath);
    const fileSha256 = createHash("sha256").update(fs.readFileSync(files.packagePath)).digest("hex");
    fs.writeFileSync(`${files.packagePath}.sha256`, `${fileSha256}  ${path.basename(files.packagePath)}\n`);
    const report = {
      generatedAt: new Date().toISOString(),
      packageId: pkg.manifest.packageId,
      packagePath: files.packagePath,
      manifestPath: files.manifestPath,
      checksum: pkg.manifest.checksum,
      fileSha256,
      sourceEnvironment: pkg.manifest.sourceEnvironment,
      totalRecords: pkg.manifest.totalRecords,
      applicable: pkg.manifest.totalApplicable,
      exceptions: pkg.manifest.totalExceptions,
      maxCode: pkg.manifest.maxCode,
      exceptionReasons: pkg.payload.exceptions.reduce<Record<string, number>>((accumulator, exception) => {
        accumulator[exception.reason] = (accumulator[exception.reason] ?? 0) + 1;
        return accumulator;
      }, {}),
      originCounts: pkg.payload.records.reduce<Record<string, number>>((accumulator, record) => {
        accumulator[record.origin] = (accumulator[record.origin] ?? 0) + 1;
        return accumulator;
      }, {}),
    };
    const reportPath = writeReport(
      path.join(PROJECT_ROOT, "reports", "institutional-code-portability"),
      `export-${pkg.manifest.packageId}.json`,
      report,
    );
    console.log(JSON.stringify({ ...report, reportPath, note: "Paquete fuera del repositorio; no versionar." }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => { console.error(error); process.exit(1); });
