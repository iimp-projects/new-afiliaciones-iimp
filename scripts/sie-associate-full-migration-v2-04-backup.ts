/**
 * SIE-ASSOCIATE-FULL-MIGRATION-V2-04 — Respaldo verificable LOCAL (before-image).
 *
 * Genera un respaldo lógico de las tablas que se modificarán (sie_associate_records,
 * persons) y registra conteos de las tablas económicas. El respaldo se guarda FUERA
 * del repositorio (directorio temporal) para no incorporar datos personales al repo.
 */
import "dotenv/config";
import { createHash } from "node:crypto";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";

const BACKUP_DIR = join("C:\\Users\\maxic\\AppData\\Local\\Temp\\opencode", "sie-v2-04-backup");
const REPORT_DIR = join(process.cwd(), "reports", "sie-associate-full-migration-v2-04");

function sha(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

async function main(): Promise<void> {
  mkdirSync(BACKUP_DIR, { recursive: true });
  mkdirSync(REPORT_DIR, { recursive: true });

  const url = process.env.DATABASE_URL ?? "";
  const parsed = new URL(url);
  const environment = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" ? "LOCAL" : "NO-LOCAL";
  if (environment !== "LOCAL") {
    throw new Error(`BACKUP_GUARD: ambiente no LOCAL (${parsed.hostname}).`);
  }

  const prisma = new PrismaClient();
  try {
    const versionRows = await prisma.$queryRawUnsafe<Array<{ v: string }>>("SELECT version() AS v");
    const pgVersion = versionRows[0]?.v ?? "unknown";

    // La columna `vigente` aún no existe en la base (migración V2-04 sin aplicar);
    // se vuelca con SQL crudo para obtener una imagen fiel del estado BEFORE.
    const [records, persons, quotas, payments, invoices, applications, users] = await Promise.all([
      prisma.$queryRawUnsafe("SELECT * FROM sie_associate_records ORDER BY id"),
      prisma.$queryRawUnsafe("SELECT * FROM persons ORDER BY id"),
      prisma.associateQuota.count(),
      prisma.payment.count(),
      prisma.invoice.count(),
      prisma.membershipApplication.count(),
      prisma.user.count(),
    ]);

    const recordsJson = JSON.stringify(records);
    const personsJson = JSON.stringify(persons);
    const recordsHash = sha(recordsJson);
    const personsHash = sha(personsJson);

    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const recordsPath = join(BACKUP_DIR, `sie_associate_records-${timestamp}.json`);
    const personsPath = join(BACKUP_DIR, `persons-${timestamp}.json`);
    writeFileSync(recordsPath, recordsJson, "utf8");
    writeFileSync(personsPath, personsJson, "utf8");

    const recordRows = records as Array<{ id: number }>;
    const personRows = persons as Array<{ id: number }>;
    const maxRecordId = recordRows.reduce((m, r) => Math.max(m, r.id), 0);
    const maxPersonId = personRows.reduce((m, p) => Math.max(m, p.id), 0);

    const verification = {
      generatedAt: new Date().toISOString(),
      environment,
      database: { host: parsed.hostname, name: decodeURIComponent(parsed.pathname.replace(/^\//, "")) },
      postgresVersion: pgVersion,
      backup: {
        recordsPath,
        personsPath,
        recordsHash,
        personsHash,
        recordCount: recordRows.length,
        personCount: personRows.length,
        maxRecordId,
        maxPersonId,
        note: "Respaldo lógico guardado fuera del repositorio (datos personales no se incorporan al repo).",
      },
      countsBefore: { quotas, payments, invoices, applications, users },
    };

    writeFileSync(join(REPORT_DIR, "backup-verification.json"), JSON.stringify(verification, null, 2), "utf8");
    console.log(JSON.stringify({ status: "BACKUP_OK", environment, recordsHash, personsHash, countsBefore: verification.countsBefore }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error(JSON.stringify({ status: "BACKUP_FAILED", message: e instanceof Error ? e.message : String(e) })); process.exit(1); });
