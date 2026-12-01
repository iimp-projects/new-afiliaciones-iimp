/**
 * R35 — FASE G: extensión de catálogos de QA a partir del target local validado.
 *
 * Extrae los registros presentes en el target local (bd_afiliaciones_migration_test)
 * y ausentes en QA (por clave jerárquica de nombre normalizado) y los aplica de forma
 * idempotente. Los INSERTs se agrupan en lotes multi-fila y corren en una transacción
 * para minimizar round-trips y asegurar atomicidad.
 *
 * Uso: DRY_RUN (default) | apply
 */
import { Client } from "pg";

const APPLY = process.argv[2] === "apply";

function urls() {
  const local = process.env.LOCAL_DB_URL ?? "postgresql://postgres:admin@localhost:5432/bd_afiliaciones_migration_test?schema=public";
  const qa = process.env.TARGET_DB_URL ?? process.env.QA_DB_URL ?? "";
  return { local, qa };
}

const norm = (s: string | null | undefined): string =>
  (s ?? "").toString().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();

const SSL = process.env.PGSSL === "1" ? { rejectUnauthorized: false } : false;

/** Inserta `rows` en `table` por lotes de `batch` filas; devuelve filas RETURNING. */
async function batchInsert(
  c: Client,
  table: string,
  columns: string[],
  rows: unknown[][],
  returning: string,
): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const values = chunk.map((r, ri) => `(${r.map((_, ci) => `$${ri * r.length + ci + 1}`).join(",")})`).join(",");
    const params = chunk.flat();
    const sql = `INSERT INTO ${table} (${columns.join(",")}) VALUES ${values} RETURNING ${returning}`;
    const res = await c.query(sql, params);
    out.push(...res.rows);
  }
  return out;
}

async function main() {
  const { local, qa } = urls();
  const lc = new Client({ connectionString: local, ssl: SSL });
  const qc = new Client({ connectionString: qa, ssl: SSL });
  await lc.connect();
  await qc.connect();

  // ---- read phase (identical for dry-run and apply) ----
  const qaCountries = (await qc.query(`SELECT id, iso_code, name FROM catalog_countries`)).rows;
  const localCountries = (await lc.query(`SELECT iso_code, phone_code, name, code, is_active FROM catalog_countries`)).rows;
  const cByIso = new Map(qaCountries.map((r) => [norm(r.iso_code), r.id]));
  const cByName = new Map(qaCountries.map((r) => [norm(r.name), r.id]));
  const newCountries = localCountries.filter((r) => !cByIso.has(norm(r.iso_code)) && !cByName.has(norm(r.name)));

  const qaDepts = (await qc.query(`SELECT d.id, d.name, d.ubigeo_code, d.code, d.is_active, c.iso_code FROM catalog_departments d JOIN catalog_countries c ON c.id = d.country_id`)).rows;
  const localDepts = (await lc.query(`SELECT d.name, d.ubigeo_code, d.code, d.is_active, c.iso_code FROM catalog_departments d JOIN catalog_countries c ON c.id = d.country_id`)).rows;
  const qaDeptKey = new Set(qaDepts.map((r) => `${norm(r.iso_code)}::${norm(r.name)}`));
  const newDepts = localDepts.filter((r) => !qaDeptKey.has(`${norm(r.iso_code)}::${norm(r.name)}`));

  const qaProvs = (await qc.query(`SELECT p.name, d.name dept, c.iso_code FROM catalog_provinces p JOIN catalog_departments d ON d.id = p.department_id JOIN catalog_countries c ON c.id = d.country_id`)).rows;
  const localProvs = (await lc.query(`SELECT p.name, p.ubigeo_code, p.code, p.is_active, d.name dept, c.iso_code FROM catalog_provinces p JOIN catalog_departments d ON d.id = p.department_id JOIN catalog_countries c ON c.id = d.country_id`)).rows;
  const qaProvKey = new Set(qaProvs.map((r) => `${norm(r.iso_code)}::${norm(r.dept)}::${norm(r.name)}`));
  const newProvs = localProvs.filter((r) => !qaProvKey.has(`${norm(r.iso_code)}::${norm(r.dept)}::${norm(r.name)}`));

  const qaDists = (await qc.query(`SELECT d.name, p.name prov, dp.name dept, c.iso_code FROM catalog_districts d JOIN catalog_provinces p ON p.id = d.province_id JOIN catalog_departments dp ON dp.id = p.department_id JOIN catalog_countries c ON c.id = dp.country_id`)).rows;
  const localDists = (await lc.query(`SELECT d.name, d.ubigeo_code, d.code, d.is_active, p.name prov, dp.name dept, c.iso_code FROM catalog_districts d JOIN catalog_provinces p ON p.id = d.province_id JOIN catalog_departments dp ON dp.id = p.department_id JOIN catalog_countries c ON c.id = dp.country_id`)).rows;
  const qaDistKey = new Set(qaDists.map((r) => `${norm(r.iso_code)}::${norm(r.dept)}::${norm(r.prov)}::${norm(r.name)}`));
  const newDists = localDists.filter((r) => !qaDistKey.has(`${norm(r.iso_code)}::${norm(r.dept)}::${norm(r.prov)}::${norm(r.name)}`));

  const qaUnis = (await qc.query(`SELECT u.name, c.iso_code FROM catalog_universities u JOIN catalog_countries c ON c.id = u.country_id`)).rows;
  const localUnis = (await lc.query(`SELECT u.name, u.code, u.acronym, u.website, u.is_licensed, u.is_public, u.is_active, u.logo_url, u.website_url, u.facebook_url, u.instagram_url, u.linkedin_url, u.youtube_url, c.iso_code FROM catalog_universities u JOIN catalog_countries c ON c.id = u.country_id`)).rows;
  const qaUniKey = new Set(qaUnis.map((r) => norm(r.name)));
  const newUnis = localUnis.filter((r) => !qaUniKey.has(norm(r.name)));

  const qaSpecs = (await qc.query(`SELECT s.name, sc.name cat FROM catalog_specialties s LEFT JOIN catalog_specialty_categories sc ON sc.id = s.specialty_category_id`)).rows;
  const localSpecs = (await lc.query(`SELECT s.name, s.code, s.description, s.is_active, sc.name cat FROM catalog_specialties s LEFT JOIN catalog_specialty_categories sc ON sc.id = s.specialty_category_id`)).rows;
  const qaSpecKey = new Set(qaSpecs.map((r) => norm(r.name)));
  const newSpecs = localSpecs.filter((r) => !qaSpecKey.has(norm(r.name)));

  const summary = {
    countries: newCountries.length,
    departments: newDepts.length,
    provinces: newProvs.length,
    districts: newDists.length,
    universities: newUnis.length,
    specialties: newSpecs.length,
  };
  const total = Object.values(summary).reduce((a, b) => a + b, 0);
  process.stdout.write(JSON.stringify({ mode: APPLY ? "APPLY" : "DRY_RUN", extensionCounts: summary, total }) + "\n");

  if (!APPLY) {
    await lc.end();
    await qc.end();
    return;
  }

  await qc.query("BEGIN");
  try {
    const now = new Date();

    // countries
    const insertedCountries = await batchInsert(
      qc, "catalog_countries", ["iso_code", "phone_code", "name", "code", "is_active", "updated_at"],
      newCountries.map((r) => [r.iso_code, r.phone_code, r.name, r.code, r.is_active, now]), "id, iso_code",
    );
    const isoToId = new Map(cByIso);
    const idToIso = new Map(qaCountries.map((r) => [r.id, norm(r.iso_code)]));
    for (const r of insertedCountries) {
      isoToId.set(norm(r.iso_code as string), r.id as number);
      idToIso.set(r.id as number, norm(r.iso_code as string));
    }

    // departments
    const deptRows = newDepts.map((r) => [isoToId.get(norm(r.iso_code)), r.ubigeo_code, r.name, r.code, r.is_active, now]);
    const insertedDepts = await batchInsert(qc, "catalog_departments", ["country_id", "ubigeo_code", "name", "code", "is_active", "updated_at"], deptRows, "id, name, country_id");
    const deptKeyToId = new Map(qaDepts.map((r) => [`${norm(r.iso_code)}::${norm(r.name)}`, r.id]));
    for (const r of insertedDepts) deptKeyToId.set(`${idToIso.get(r.country_id as number)}::${norm(r.name as string)}`, r.id as number);

    // provinces
    const provRows = newProvs.map((r) => [deptKeyToId.get(`${norm(r.iso_code)}::${norm(r.dept)}`), r.ubigeo_code, r.name, r.code, r.is_active, now]);
    await batchInsert(qc, "catalog_provinces", ["department_id", "ubigeo_code", "name", "code", "is_active", "updated_at"], provRows, "id");

    const qaProvFull = (await qc.query(`SELECT p.id, p.name, d.name dept, c.iso_code FROM catalog_provinces p JOIN catalog_departments d ON d.id = p.department_id JOIN catalog_countries c ON c.id = d.country_id`)).rows;
    const provKeyToId = new Map(qaProvFull.map((r) => [`${norm(r.iso_code)}::${norm(r.dept)}::${norm(r.name)}`, r.id]));

    // districts
    const distRows = newDists.map((r) => [provKeyToId.get(`${norm(r.iso_code)}::${norm(r.dept)}::${norm(r.prov)}`), r.ubigeo_code, r.name, r.code, r.is_active, now]);
    await batchInsert(qc, "catalog_districts", ["province_id", "ubigeo_code", "name", "code", "is_active", "updated_at"], distRows, "id");

    // universities
    const uniRows = newUnis.map((r) => [r.name, isoToId.get(norm(r.iso_code)), r.code, r.acronym, r.website, r.is_licensed, r.is_public, r.is_active, r.logo_url, r.website_url, r.facebook_url, r.instagram_url, r.linkedin_url, r.youtube_url, now]);
    await batchInsert(qc, "catalog_universities", ["name", "country_id", "code", "acronym", "website", "is_licensed", "is_public", "is_active", "logo_url", "website_url", "facebook_url", "instagram_url", "linkedin_url", "youtube_url", "updated_at"], uniRows, "id");

    // specialties
    const qaCat = (await qc.query(`SELECT id, name FROM catalog_specialty_categories`)).rows;
    const catByName = new Map(qaCat.map((r) => [norm(r.name), r.id]));
    const specRows = newSpecs.map((r) => [r.name, r.code, r.description, r.cat ? catByName.get(norm(r.cat)) ?? null : null, r.is_active, now]);
    await batchInsert(qc, "catalog_specialties", ["name", "code", "description", "specialty_category_id", "is_active", "updated_at"], specRows, "id");

    await qc.query("COMMIT");

    const verify = {
      countries: (await qc.query(`SELECT count(*)::int n FROM catalog_countries`)).rows[0].n,
      departments: (await qc.query(`SELECT count(*)::int n FROM catalog_departments`)).rows[0].n,
      provinces: (await qc.query(`SELECT count(*)::int n FROM catalog_provinces`)).rows[0].n,
      districts: (await qc.query(`SELECT count(*)::int n FROM catalog_districts`)).rows[0].n,
      universities: (await qc.query(`SELECT count(*)::int n FROM catalog_universities`)).rows[0].n,
      specialties: (await qc.query(`SELECT count(*)::int n FROM catalog_specialties`)).rows[0].n,
    };
    process.stdout.write(JSON.stringify({ applied: summary, qaTotalsAfter: verify }) + "\n");
  } catch (error) {
    await qc.query("ROLLBACK");
    throw error;
  }

  await lc.end();
  await qc.end();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
