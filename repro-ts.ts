import { Client } from "pg";
import { findUnauthorizedChange, normalizeForComparison } from "./modules/afiliaciones/postulacion/DraftComparison";

function writePath(previous: any, path: string, value: any): any {
  const next = structuredClone(previous);
  const keys = path.split(".");
  let cursor = next;
  keys.forEach((key, index) => {
    if (index === keys.length - 1) cursor[key] = value;
    else { cursor[key] ??= /^\d+$/.test(keys[index + 1]) ? [] : {}; cursor = cursor[key]; }
  });
  return next;
}

async function main() {
  const client = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await client.connect();
  const res = await client.query(`SELECT "draftData" FROM membership_applications WHERE "trackingCode" = $1`, ["LEGACY-8109"]);
  const current = res.rows[0].draftData as Record<string, unknown>;

  const dataDraft = JSON.parse(JSON.stringify(current));
  const correctionDraft = writePath(dataDraft, "academicStudies.0.universityLetter", { url: "https://x/y.pdf", name: "carta.pdf", type: "application/pdf" });
  const proposed = JSON.parse(JSON.stringify(correctionDraft));

  const allowed = new Set(["academicStudies.0.universityLetter"]);

  const result = findUnauthorizedChange(current, proposed, allowed);
  console.log("findUnauthorizedChange result:", JSON.stringify(result));

  console.log("normalize(current.academicStudies[0]):", JSON.stringify(normalizeForComparison((current.academicStudies as any[])[0])));
  console.log("normalize(proposed.academicStudies[0]):", JSON.stringify(normalizeForComparison((proposed.academicStudies as any[])[0])));

  await client.end();
}

main().catch((e) => { console.error(e.message); process.exit(1); });
