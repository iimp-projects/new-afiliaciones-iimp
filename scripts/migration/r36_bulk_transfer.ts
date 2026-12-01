/**
 * R36 — BULK TRANSFER del dataset R34 hacia una copia local de QA.
 * Idempotente: los parents ya existentes (natural key / trackingCode) se omiten y
 * sus hijos no se reinsertan. Los INSERTs se agrupan en lotes de 500 filas.
 */
import { Client } from "pg";

const LOCAL = process.env.LOCAL_DB_URL ?? "postgresql://postgres:admin@localhost:5432/bd_afiliaciones_migration_test?schema=public";
const TARGET = process.env.TARGET_DB_URL ?? "postgresql://postgres:admin@localhost:5432/bd_afiliaciones_qa_clone?schema=public";
const SSL = process.env.PGSSL === "1" ? { rejectUnauthorized: false } : false;
const APPLY = process.argv[2] === "apply";
const BATCH = 500;

async function main() {
  const local = new Client({ connectionString: LOCAL, ssl: SSL });
  const tgt = new Client({ connectionString: TARGET, ssl: SSL });
  await local.connect();
  await tgt.connect();

  const stats: Record<string, unknown> = {};

  // --- country map by iso_code ---
  const lc = (await local.query(`SELECT id, iso_code FROM catalog_countries`)).rows;
  const tc = (await tgt.query(`SELECT id, iso_code FROM catalog_countries`)).rows;
  const tgtByIso = new Map(tc.map((r) => [r.iso_code, r.id]));
  const countryMap = new Map<number, number>();
  for (const r of lc) countryMap.set(r.id, tgtByIso.get(r.iso_code));
  stats.countryUnresolved = lc.filter((r) => countryMap.get(r.id) === undefined).length;

  // --- target existing persons + tracking codes ---
  const tgtPersons = (await tgt.query(`SELECT id, document_type, document_number FROM persons`)).rows;
  const tgtPersonByKey = new Map(tgtPersons.map((r) => [`${r.document_type}:${r.document_number}`, r.id]));
  const tgtTracking = new Set((await tgt.query(`SELECT "trackingCode" FROM membership_applications`)).rows.map((r) => r.trackingCode));

  async function child(table: string, cols: string[], rows: unknown[][]) {
    for (let i = 0; i < rows.length; i += BATCH) {
      const chunk = rows.slice(i, i + BATCH);
      if (APPLY) {
        await tgt.query(
          `INSERT INTO ${table} (${cols.join(",")}) VALUES ${chunk.map((r, ri) => `(${r.map((_, ci) => `$${ri * r.length + ci + 1}`).join(",")})`).join(",")}`,
          chunk.flat(),
        );
      }
    }
    return rows.length;
  }

  // --- 1. persons ---
  if (APPLY) await tgt.query("BEGIN");
  try {
  const localPersons = (await local.query(`SELECT * FROM persons ORDER BY id`)).rows;
  const personFkMap = new Map<number, number>();
  const newPersonIds = new Set<number>();
  const skippedPersonIds = new Set<number>();
  let personsInserted = 0, personsSkipped = 0;
  for (const p of localPersons) {
    const key = `${p.document_type}:${p.document_number}`;
    if (tgtPersonByKey.has(key)) {
      personFkMap.set(p.id, tgtPersonByKey.get(key)!);
      skippedPersonIds.add(p.id);
      personsSkipped++;
      continue;
    }
    if (APPLY) {
      const r = await tgt.query(
        `INSERT INTO persons (document_type, document_number, first_name, paternal_last_name, maternal_last_name, gender, civil_status, birth_date, birth_place, nationality_id, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
        [p.document_type, p.document_number, p.first_name, p.paternal_last_name, p.maternal_last_name, p.gender, p.civil_status, p.birth_date, p.birth_place, p.nationality_id != null ? countryMap.get(p.nationality_id) : null, p.created_at, p.updated_at],
      );
      personFkMap.set(p.id, r.rows[0].id);
    } else {
      personFkMap.set(p.id, 0);
    }
    newPersonIds.add(p.id);
    personsInserted++;
  }
  stats.personsInserted = personsInserted;
  stats.personsSkipped = personsSkipped;

  // --- 2. membership_applications ---
  const localApps = (await local.query(`SELECT * FROM membership_applications ORDER BY id`)).rows;
  const appMap = new Map<number, number>();
  const newAppIds = new Set<number>();
  const skippedAppIds = new Set<number>();
  let appsInserted = 0, appsSkipped = 0;
  for (const a of localApps) {
    if (a.personId != null && skippedPersonIds.has(a.personId)) {
      skippedAppIds.add(a.id);
      appsSkipped++;
      continue;
    }
    if (tgtTracking.has(a.trackingCode)) {
      const existing = (await tgt.query(`SELECT id FROM membership_applications WHERE "trackingCode"=$1`, [a.trackingCode])).rows[0];
      appMap.set(a.id, existing.id);
      skippedAppIds.add(a.id);
      appsSkipped++;
      continue;
    }
    const newPersonId = a.personId != null ? personFkMap.get(a.personId) : null;
    let draftData = a.draftData;
    if (draftData && typeof draftData === "object") {
      const pi = draftData.personalInformation;
      if (pi && typeof pi === "object" && pi.countryId != null) {
        draftData = { ...draftData, personalInformation: { ...pi, countryId: countryMap.get(pi.countryId) ?? pi.countryId } };
      }
    }
    if (APPLY) {
      const r = await tgt.query(
        `INSERT INTO membership_applications (status, "affiliateType", "applicationCode", "currentStep", "documentNumber", "documentType", email, phone, "trackingCode", "personId", "draftData", "submittedAt", "createdAt", "updatedAt", "verifiedAt", "correspondencePreference", "lastAccessAt", "deletedAt", "expiresAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id`,
        [a.status, a.affiliateType, a.applicationCode, a.currentStep, a.documentNumber, a.documentType, a.email, a.phone, a.trackingCode, newPersonId, draftData, a.submittedAt, a.createdAt, a.updatedAt, a.verifiedAt, a.correspondencePreference, a.lastAccessAt, a.deletedAt, a.expiresAt],
      );
      appMap.set(a.id, r.rows[0].id);
    } else {
      appMap.set(a.id, 0);
    }
    newAppIds.add(a.id);
    appsInserted++;
  }
  stats.appsInserted = appsInserted;
  stats.appsSkipped = appsSkipped;

  // --- 3..9 children (only for newly-inserted parents) ---
  const localContacts = (await local.query(`SELECT * FROM person_contacts ORDER BY id`)).rows;
  const contacts = localContacts.filter((r) => newPersonIds.has(r.person_id));
  stats.contacts = await child("person_contacts", ["person_id", "phone_type", "phone_number", "email", "is_primary", "created_at", "updated_at"], contacts.map((r) => [personFkMap.get(r.person_id), r.phone_type, r.phone_number, r.email, r.is_primary, r.created_at, r.updated_at]));

  const localAddr = (await local.query(`SELECT * FROM person_addresses ORDER BY id`)).rows;
  const addr = localAddr.filter((r) => newPersonIds.has(r.person_id));
  stats.addresses = await child("person_addresses", ["person_id", "district_id", "address_type_id", "street", "reference", "zip_code", "is_primary", "created_at", "updated_at", "country_id", "foreign_region", "foreign_city"], addr.map((r) => [personFkMap.get(r.person_id), r.district_id, r.address_type_id, r.street, r.reference, r.zip_code, r.is_primary, r.created_at, r.updated_at, r.country_id != null ? countryMap.get(r.country_id) : null, r.foreign_region, r.foreign_city]));

  const localAcad = (await local.query(`SELECT * FROM professional_academics ORDER BY id`)).rows;
  const acad = localAcad.filter((r) => newPersonIds.has(r.person_id));
  stats.academics = await child("professional_academics", ["person_id", "study_level", "degree_id", "university_id", "specialty_id", "degree_title", "professional_association", "license_number", "graduation_year", "term_or_semester", "created_at", "updated_at"], acad.map((r) => [personFkMap.get(r.person_id), r.study_level, r.degree_id, r.university_id, r.specialty_id, r.degree_title, r.professional_association, r.license_number, r.graduation_year, r.term_or_semester, r.created_at, r.updated_at]));

  const localEmp = (await local.query(`SELECT * FROM professional_employment ORDER BY id`)).rows;
  const emp = localEmp.filter((r) => newPersonIds.has(r.person_id));
  stats.employment = await child("professional_employment", ["person_id", "company_id", "position_id", "area", "working_address", "work_phone", "work_extension", "work_email", "created_at", "updated_at"], emp.map((r) => [personFkMap.get(r.person_id), r.company_id, r.position_id, r.area, r.working_address, r.work_phone, r.work_extension, r.work_email, r.created_at, r.updated_at]));

  const localApprovals = (await local.query(`SELECT * FROM membership_approvals ORDER BY id`)).rows;
  const approvals = localApprovals.filter((r) => newAppIds.has(r.application_id));
  stats.approvals = await child("membership_approvals", ["application_id", "sponsor_person_id", "sponsor_code", "status", "transaction_date", "rejection_reason", "resend_history", "chat_messages", "created_at", "updated_at"], approvals.map((r) => [appMap.get(r.application_id), personFkMap.get(r.sponsor_person_id), r.sponsor_code, r.status, r.transaction_date, r.rejection_reason, r.resend_history, r.chat_messages, r.created_at, r.updated_at]));

  const localDocs = (await local.query(`SELECT * FROM membership_documents ORDER BY id`)).rows;
  const docs = localDocs.filter((r) => newAppIds.has(r.application_id));
  stats.documents = await child("membership_documents", ["id", "application_id", "category", "file_url", "file_name", "mime_type", "size_bytes", "ai_validation_status", "ai_confidence_score", "ai_extracted_data", "ai_model_used", "validated_at", "approved_by_id", "rejection_reason", "created_at", "updated_at"], docs.map((r) => [r.id, appMap.get(r.application_id), r.category, r.file_url, r.file_name, r.mime_type, r.size_bytes, r.ai_validation_status, r.ai_confidence_score, r.ai_extracted_data, r.ai_model_used, r.validated_at, r.approved_by_id, r.rejection_reason, r.created_at, r.updated_at]));

  const localVals = (await local.query(`SELECT * FROM membership_validations ORDER BY id`)).rows;
  const vals = localVals.filter((r) => newAppIds.has(r.application_id));
  stats.validations = await child("membership_validations", ["application_id", "department_id", "status", "validated_by_id", "validated_at", "created_at", "updated_at"], vals.map((r) => [appMap.get(r.application_id), r.department_id, r.status, r.validated_by_id, r.validated_at, r.created_at, r.updated_at]));

  // --- 10. payments (idempotent by application_id) ---
  const localPays = (await local.query(`SELECT * FROM payments ORDER BY id`)).rows;
  const pays = localPays.filter((r) => newAppIds.has(r.application_id));
  const paymentMap = new Map<number, number>();
  const newPaymentIds = new Set<number>();
  let payInserted = 0;
  for (const p of pays) {
    if (APPLY) {
      const r = await tgt.query(
        `INSERT INTO payments (application_id, gateway, transaction_id, authorization_code, response_code, total_amount, currency, status, payment_date, gateway_payload, created_at, updated_at, confirmation_email_sent_at, gateway_transaction_date, card_brand, masked_card, payment_channel, failure_code, failure_reason, gateway_error_code, failure_at, action_code, card_type, trace_number, registration_amount, membership_fee_amount, payment_method, payment_brand) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28) RETURNING id`,
        [appMap.get(p.application_id), p.gateway, p.transaction_id, p.authorization_code, p.response_code, p.total_amount, p.currency, p.status, p.payment_date, p.gateway_payload, p.created_at, p.updated_at, p.confirmation_email_sent_at, p.gateway_transaction_date, p.card_brand, p.masked_card, p.payment_channel, p.failure_code, p.failure_reason, p.gateway_error_code, p.failure_at, p.action_code, p.card_type, p.trace_number, p.registration_amount, p.membership_fee_amount, p.payment_method, p.payment_brand],
      );
      paymentMap.set(p.id, r.rows[0].id);
    } else {
      paymentMap.set(p.id, 0);
    }
    newPaymentIds.add(p.id);
    payInserted++;
  }
  stats.payments = payInserted;

  const localBill = (await local.query(`SELECT * FROM billings ORDER BY id`)).rows;
  const bill = localBill.filter((r) => newPaymentIds.has(r.payment_id));
  stats.billings = await child("billings", ["payment_id", "tax_id", "business_name", "billing_address", "country_id", "billing_email", "created_at", "updated_at", "document_type", "receipt_type", "billing_contact", "verification_source", "verification_status", "verified_business_name", "verified_billing_address", "verified_tax_status", "verified_tax_condition", "verified_at"], bill.map((r) => [paymentMap.get(r.payment_id), r.tax_id, r.business_name, r.billing_address, r.country_id, r.billing_email, r.created_at, r.updated_at, r.document_type, r.receipt_type, r.billing_contact, r.verification_source, r.verification_status, r.verified_business_name, r.verified_billing_address, r.verified_tax_status, r.verified_tax_condition, r.verified_at]));

  stats.dependentRowsSkipped = {
    contacts: localContacts.length - contacts.length,
    addresses: localAddr.length - addr.length,
    academics: localAcad.length - acad.length,
    employment: localEmp.length - emp.length,
    approvals: localApprovals.length - approvals.length,
    documents: localDocs.length - docs.length,
    validations: localVals.length - vals.length,
    payments: localPays.length - pays.length,
    billings: localBill.length - bill.length,
  };

  } catch (error) {
    if (APPLY) await tgt.query("ROLLBACK");
    throw error;
  }
  if (APPLY) await tgt.query("COMMIT");

  console.log(JSON.stringify({ mode: APPLY ? "APPLY" : "DRY_RUN", stats }, null, 2));

  await local.end();
  await tgt.end();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
