import "dotenv/config";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function find(dni: string) {
  const persons = await prisma.person.findMany({
    where: { documentNumber: dni },
    select: {
      id: true, documentType: true, documentNumber: true, firstName: true, paternalLastName: true, maternalLastName: true,
      user: { select: { id: true, email: true, type: true, status: true } },
      applications: { select: { id: true, applicationCode: true, status: true } },
      sieAssociateRecords: { select: { id: true, externalCode: true, sourceType: true, linkStatus: true } },
      _count: { select: { endorsementsGiven: true } },
    },
  });
  return persons;
}

async function main() {
  for (const dni of ["45052026", "45053026"]) {
    const persons = await find(dni);
    console.log(`\n===== DNI ${dni} => ${persons.length} personas =====`);
    for (const p of persons) {
      console.log(`  person #${p.id} ${p.documentType} ${p.documentNumber} ${p.firstName} ${p.paternalLastName} ${p.maternalLastName ?? ""}`);
      console.log(`    user: ${p.user ? `${p.user.type}/${p.user.status} ${p.user.email}` : "NONE"}`);
      console.log(`    applications: ${p.applications.map(a => `${a.applicationCode}(${a.status})`).join(", ") || "—"}`);
      console.log(`    sieRecords: ${p.sieAssociateRecords.map(s => `${s.externalCode}/${s.sourceType}/${s.linkStatus}`).join(", ") || "—"}`);
      console.log(`    sponsorApprovals: ${p._count.endorsementsGiven}`);
    }
  }

  // membresías / aprobaciones que referencien como sponsor por documento (por si acaso)
  const raw = await prisma.$queryRawUnsafe<any[]>(`
    SELECT ma.id, ma.application_id, pe.document_number, pe.first_name, pe.paternal_last_name
    FROM membership_approvals ma
    JOIN persons pe ON pe.id = ma.sponsor_person_id
    WHERE pe.document_number IN ('45052026','45053026')
  `);
  console.log(`\nmembership_approvals sponsor con esos DNI: ${raw.length}`);
  for (const r of raw) console.log(`  approval #${r.id} app=${r.application_id} doc=${r.document_number} ${r.first_name} ${r.paternal_last_name}`);
}

main().catch((e) => { console.error("FATAL", e instanceof Error ? e.message : String(e)); process.exit(1); }).finally(() => prisma.$disconnect());
