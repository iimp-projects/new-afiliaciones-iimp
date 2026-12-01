/**
 * R30 post-execute audit. Reads only the explicitly named local simulation DB.
 * It deliberately starts a READ ONLY transaction and emits aggregates only.
 */
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { Client } from "pg";

function envFile(): Record<string, string> {
  return Object.fromEntries(
    readFileSync(".env", "utf8")
      .split(/\r?\n/)
      .filter((line) => line && !line.trimStart().startsWith("#") && line.includes("="))
      .map((line) => {
        const at = line.indexOf("=");
        return [line.slice(0, at), line.slice(at + 1).replace(/^"|"$/g, "")];
      }),
  );
}

async function main() {
  const databaseUrl = new URL(envFile().DATABASE_URL);
  databaseUrl.pathname = "/bd_afiliaciones_migration_test";
  const client = new Client({ connectionString: databaseUrl.toString() });
  await client.connect();
  try {
    await client.query("BEGIN READ ONLY");
    const query = (sql: string) => client.query(sql).then((result) => result.rows);
    const [database, counts, multimodal, sponsors] = await Promise.all([
      query("SELECT current_database() AS name"),
      query(`SELECT
        (SELECT count(*) FROM persons) AS persons,
        (SELECT count(*) FROM membership_applications) AS applications,
        (SELECT count(*) FROM person_contacts) AS contacts,
        (SELECT count(*) FROM person_addresses) AS addresses,
        (SELECT count(*) FROM professional_academics) AS academics,
        (SELECT count(*) FROM professional_employment) AS employments,
        (SELECT count(*) FROM membership_approvals) AS approvals,
        (SELECT count(*) FROM membership_documents) AS documents,
        (SELECT count(*) FROM membership_validations) AS validations,
        (SELECT count(*) FROM payments) AS payments,
        (SELECT count(*) FROM billings) AS billings,
        (SELECT count(*) FROM auth_users) AS auth_users`),
      query(`WITH multimodal AS (
        SELECT "personId"
        FROM membership_applications
        GROUP BY "personId"
        HAVING count(*) = 2
          AND count(*) FILTER (WHERE "affiliateType" = 'ACTIVE') = 1
          AND count(*) FILTER (WHERE "affiliateType" = 'STUDENT') = 1
      ) SELECT
        (SELECT count(*) FROM multimodal) AS persons,
        (SELECT count(*) FROM membership_applications a JOIN multimodal m ON m."personId" = a."personId") AS applications,
        (SELECT count(*) FROM person_contacts c JOIN multimodal m ON m."personId" = c.person_id) AS contacts,
        (SELECT count(*) FROM person_addresses a JOIN multimodal m ON m."personId" = a.person_id) AS addresses,
        (SELECT count(*) FROM professional_academics a JOIN multimodal m ON m."personId" = a.person_id) AS academics,
        (SELECT count(*) FROM professional_employment e JOIN multimodal m ON m."personId" = e.person_id) AS employments`),
      query(`SELECT
        count(DISTINCT approval.sponsor_person_id) AS sponsor_persons,
        count(DISTINCT approval.sponsor_person_id) FILTER (WHERE sponsor.id IN (SELECT DISTINCT "personId" FROM membership_applications)) AS sponsor_applicant_overlap,
        count(DISTINCT approval.sponsor_person_id) FILTER (WHERE sponsor.id NOT IN (SELECT DISTINCT "personId" FROM membership_applications)) AS sponsor_only
      FROM membership_approvals approval
      JOIN persons sponsor ON sponsor.id = approval.sponsor_person_id`),
    ]);
    const applications = await query(`WITH multimodal AS (
      SELECT "personId" FROM membership_applications GROUP BY "personId"
      HAVING count(*) = 2 AND count(*) FILTER (WHERE "affiliateType" = 'ACTIVE') = 1
        AND count(*) FILTER (WHERE "affiliateType" = 'STUDENT') = 1
    ) SELECT a."personId", a."affiliateType", a."trackingCode"
      FROM membership_applications a JOIN multimodal m ON m."personId" = a."personId"`);
    const sourceUrl = new URL(envFile().DATABASE_URL);
    sourceUrl.pathname = "/bdafiliacion";
    const source = new Client({
      connectionString: sourceUrl.toString(),
      options: "-c default_transaction_read_only=on",
    });
    await source.connect();
    try {
      const sourceRows = await source.query(`SELECT fichnro, nrodoc, modalidad, estado, tipodoc, fechareg::text
        FROM app_ficha ORDER BY fichnro ASC`);
      const dateColumns = await source.query(`SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'app_ficha'
          AND (data_type IN ('date', 'timestamp without time zone', 'timestamp with time zone')
            OR column_name ILIKE '%fecha%' OR column_name ILIKE '%fec%')
        ORDER BY ordinal_position`);
      const ids = applications.map((application) => Number(String(application.trackingCode).replace(/^LEGACY-/, "")));
      const sourceApplications = await source.query(
        "SELECT fichnro, fechareg FROM app_ficha WHERE fichnro = ANY($1::int[])", [ids],
      );
      const byRecord = new Map(sourceApplications.rows.map((row) => [Number(row.fichnro), row.fechareg ? new Date(row.fechareg).getTime() : null]));
      const byPerson = new Map<number, typeof applications>();
      for (const application of applications) {
        const list = byPerson.get(application.personId) ?? [];
        list.push(application); byPerson.set(application.personId, list);
      }
      const dateComparison = { activeNewer: 0, studentNewer: 0, sameDate: 0, dateMissing: 0 };
      for (const pair of byPerson.values()) {
        const active = pair.find((item) => item.affiliateType === "ACTIVE")!;
        const student = pair.find((item) => item.affiliateType === "STUDENT")!;
        const activeDate = byRecord.get(Number(String(active.trackingCode).replace(/^LEGACY-/, "")));
        const studentDate = byRecord.get(Number(String(student.trackingCode).replace(/^LEGACY-/, "")));
        if (activeDate == null || studentDate == null) dateComparison.dateMissing += 1;
        else if (activeDate === studentDate) dateComparison.sameDate += 1;
        else if (activeDate > studentDate) dateComparison.activeNewer += 1;
        else dateComparison.studentNewer += 1;
      }
      const canonical = sourceRows.rows.map((row) => [
        row.fichnro, row.nrodoc?.trim() ?? "", row.modalidad ?? "", row.estado ?? "", row.tipodoc ?? "", row.fechareg ?? "",
      ].join("|")).join("\n");
      const fingerprint = createHash("sha256").update(canonical).digest("hex");
      console.log(JSON.stringify({ database: database[0].name, counts: counts[0], multimodal: multimodal[0], sponsors: sponsors[0], source: { rows: sourceRows.rowCount, fingerprint, dateColumns: dateColumns.rows.map((row) => row.column_name) }, dateComparison }));
    } finally {
      await source.end();
    }
  } finally {
    await client.query("ROLLBACK").catch(() => undefined);
    await client.end();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
