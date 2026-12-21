import "dotenv/config";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

type DuplicateEmailGroup = {
  normalizedEmail: string;
  users: Array<{
    id: number;
    email: string;
    status: string;
    type: string;
    deletedAt: Date | null;
    role: string | null;
    personId: number | null;
    documentType: string | null;
    documentNumber: string | null;
    activePasswordCredentials: number;
  }>;
};

async function main() {
  const duplicateEmailsRaw = await prisma.$queryRawUnsafe<Array<{ normalized_email: string }>>(`
    SELECT lower(trim(email)) AS normalized_email
    FROM auth_users
    GROUP BY lower(trim(email))
    HAVING count(*) > 1
    ORDER BY lower(trim(email))
  `);

  const duplicateEmails: DuplicateEmailGroup[] = [];
  for (const row of duplicateEmailsRaw) {
    const users = await prisma.$queryRawUnsafe<DuplicateEmailGroup["users"]>(`
      SELECT
        u.id,
        u.email,
        u.status::text AS status,
        u.type::text AS type,
        u.deleted_at AS "deletedAt",
        r.slug::text AS role,
        u.person_id AS "personId",
        p.document_type::text AS "documentType",
        p.document_number AS "documentNumber",
        (
          SELECT count(*)::int
          FROM auth_credentials c
          WHERE c.user_id = u.id AND c.type = 'PASSWORD' AND c.is_active = true
        ) AS "activePasswordCredentials"
      FROM auth_users u
      LEFT JOIN auth_roles r ON r.id = u.role_id
      LEFT JOIN persons p ON p.id = u.person_id
      WHERE lower(trim(u.email)) = $1
      ORDER BY u.id
    `, row.normalized_email);
    duplicateEmails.push({ normalizedEmail: row.normalized_email, users });
  }

  const duplicateDocuments = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(`
    SELECT
      document_type::text AS "documentType",
      upper(trim(document_number)) AS "documentNumber",
      count(*)::int AS "persons"
    FROM persons
    WHERE deleted_at IS NULL
    GROUP BY document_type, upper(trim(document_number))
    HAVING count(*) > 1
  `);

  const personContactEmailsMatchingOtherUsers = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(`
    SELECT
      pc.person_id AS "contactPersonId",
      u.id AS "userId",
      u.email,
      u.status::text AS status,
      r.slug::text AS role,
      pc.email AS "contactEmail",
      oc.person_id AS "accountPersonId"
    FROM person_contacts pc
    JOIN auth_users u ON lower(trim(u.email)) = lower(trim(pc.email))
    LEFT JOIN auth_roles r ON r.id = u.role_id
    LEFT JOIN auth_users oc ON oc.id = u.id
    WHERE pc.email IS NOT NULL
      AND trim(pc.email) <> ''
      AND (oc.person_id IS NULL OR oc.person_id <> pc.person_id)
    ORDER BY pc.person_id, u.id
  `);

  const usersWithMultipleActivePasswords = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(`
    SELECT
      user_id AS "userId",
      count(*)::int AS "activePasswordCredentials"
    FROM auth_credentials
    WHERE type = 'PASSWORD' AND is_active = true
    GROUP BY user_id
    HAVING count(*) > 1
  `);

  const usersWithMultipleRoles = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(`
    SELECT
      user_id AS "userId",
      count(*)::int AS roles
    FROM auth_user_roles
    GROUP BY user_id
    HAVING count(*) > 1
  `);

  const usersMissingRoleBackfill = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(`
    SELECT
      u.id AS "userId",
      u.email,
      u.role_id AS "roleId"
    FROM auth_users u
    LEFT JOIN auth_user_roles ur ON ur.user_id = u.id AND ur.role_id = u.role_id
    WHERE u.role_id IS NOT NULL AND ur.id IS NULL
    ORDER BY u.id
    LIMIT 100
  `);

  const report = {
    duplicateEmails,
    duplicateDocuments,
    personContactEmailsMatchingOtherUsers,
    usersWithMultipleActivePasswords,
    usersWithMultipleRoles,
    usersMissingRoleBackfill,
    summary: {
      duplicateEmailGroups: duplicateEmails.length,
      duplicateDocumentGroups: duplicateDocuments.length,
      personContactEmailMatches: personContactEmailsMatchingOtherUsers.length,
      usersWithMultipleActivePasswords: usersWithMultipleActivePasswords.length,
      usersWithMultipleRoles: usersWithMultipleRoles.length,
      usersMissingRoleBackfill: usersMissingRoleBackfill.length,
      requiresManualReview:
        duplicateEmails.length > 0 ||
        duplicateDocuments.length > 0 ||
        personContactEmailsMatchingOtherUsers.length > 0 ||
        usersWithMultipleActivePasswords.length > 0,
    },
  };

  console.log(JSON.stringify(report, null, 2));
}

main()
  .catch((error) => {
    console.error("[IDENTITY_DUPLICATE_AUDIT_ERROR]", error instanceof Error ? error.message : "unknown");
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
