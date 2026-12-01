/**
 * Diagnóstico TEMPORAL (no se usa en producción).
 *
 * Compara el draftData persistido con el payload real capturado de Chrome y
 * reporta ÚNICAMENTE la ruta rechazada y los TIPOS de los valores (nunca los
 * valores, documentos, nombres, DNI, correos, tokens ni URLs).
 *
 * Uso:
 *   npx tsx diagnose-subsanacion.ts <payload.json> [trackingCode]
 *
 *   - <payload.json>: archivo con el body del PATCH capturado (o el draftData).
 *   - [trackingCode]: por defecto "LEGACY-8109".
 *
 * Se conecta a la BD en modo LECTURA para obtener el draftData persistido y las
 * rutas autorizadas (observaciones PENDING). No modifica ningún dato.
 */
import { readFileSync } from "fs";
import { Client } from "pg";
import { findUnauthorizedChange } from "./modules/afiliaciones/postulacion/DraftComparison";

function describeType(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (Array.isArray(value)) return "array";
  if (typeof value === "object") return "object";
  return typeof value; // number | string | boolean | bigint | ...
}

function getAt(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, key) => (acc == null ? undefined : (acc as Record<string, unknown>)[key]), obj);
}

async function main() {
  const payloadFile = process.argv[2];
  const trackingCode = process.argv[3] ?? "LEGACY-8109";
  if (!payloadFile) {
    console.error("Uso: npx tsx diagnose-subsanacion.ts <payload.json> [trackingCode]");
    process.exit(2);
  }

  const raw = readFileSync(payloadFile, "utf8");
  const body = JSON.parse(raw);
  const proposed = (body && typeof body === "object" && "draftData" in body) ? body.draftData : body;

  const client = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await client.connect();

  const app = await client.query(
    `SELECT "draftData" FROM membership_applications WHERE "trackingCode" = $1`,
    [trackingCode],
  );
  if (!app.rows.length) {
    console.error("No se encontró el expediente:", trackingCode);
    process.exit(3);
  }
  const current = app.rows[0].draftData as Record<string, unknown>;

  const obs = await client.query(
    `SELECT field_paths FROM membership_observations WHERE application_id = (SELECT id FROM membership_applications WHERE "trackingCode" = $1) AND status = 'PENDING'`,
    [trackingCode],
  );
  const allowed = new Set<string>();
  for (const row of obs.rows) {
    for (const p of (Array.isArray(row.field_paths) ? row.field_paths : [])) {
      if (typeof p === "string") allowed.add(p);
    }
  }

  console.log("ALLOWED_FIELD_PATHS:", JSON.stringify([...allowed]));

  const result = findUnauthorizedChange(current, proposed, allowed);

  if (!result) {
    console.log("REJECTED_FIELD_PATH: NONE (la comparación NO rechaza con este payload)");
  } else {
    console.log("REJECTED_FIELD_PATH:", result.path);
    console.log("CURRENT_TYPE:", describeType(getAt(current, result.path)));
    console.log("PROPOSED_TYPE:", describeType(getAt(proposed, result.path)));
  }

  await client.end();
}

main().catch((e) => { console.error(e.message); process.exit(1); });
