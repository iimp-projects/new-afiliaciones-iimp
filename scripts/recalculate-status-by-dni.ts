import { prisma } from "@/lib/prisma";
import { ApplicationStatusCalculatorService } from "@/modules/afiliaciones/postulacion/Services/ApplicationStatusCalculatorService";

const REQUIRED_AREAS = ["LOGISTICA", "ASOCIADOS", "COMITE"];

async function main() {
  const args = process.argv.slice(2);
  const dni = args.find((arg) => !arg.startsWith("--"));
  const apply = args.includes("--apply");
  const allowStudent = args.includes("--allow-student");

  if (!dni) {
    console.error("Uso: tsx scripts/recalculate-status-by-dni.ts <DNI> [--apply] [--allow-student]");
    process.exit(1);
  }

  const applications = await prisma.membershipApplication.findMany({
    where: { deletedAt: null, person: { documentNumber: dni } },
    select: {
      id: true,
      status: true,
      affiliateType: true,
      documentType: true,
      documentNumber: true,
      validations: { select: { status: true, department: { select: { code: true } } } },
      approvals: { select: { status: true } },
      payments: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { status: true, gateway: true, paymentChannel: true, totalAmount: true, paymentDate: true, createdAt: true },
      },
    },
    orderBy: { id: "desc" },
  });

  if (applications.length === 0) {
    console.log(`Sin expedientes activos para DNI ${dni}.`);
    return;
  }

  for (const app of applications) {
    const areaStatus = (code: string) =>
      app.validations.find((v) => v.department.code === code)?.status ?? "PENDING";
    const activeApprovals = app.approvals.filter((a) => String(a.status) !== "INACTIVE");
    const approvedApprovals = activeApprovals.filter((a) => a.status === "APPROVED").length;
    const lastPayment = app.payments[0];
    const paymentLabel = lastPayment
      ? `${lastPayment.status} ${lastPayment.gateway}/${lastPayment.paymentChannel ?? "-"} ${lastPayment.totalAmount} fecha=${(lastPayment.paymentDate ?? lastPayment.createdAt).toISOString().slice(0, 10)}`
      : "SIN_PAGO";

    console.log(`\n#${app.id} ${app.documentType}-${app.documentNumber} tipo=${app.affiliateType}`);
    console.log(`  estado=${app.status}  pago=${paymentLabel}`);
    console.log(`  avales: ${approvedApprovals}/${activeApprovals.length} aprobados`);
    for (const code of REQUIRED_AREAS) console.log(`  area ${code}=${areaStatus(code)}`);
  }

  if (!apply) {
    console.log("\n[dry-run] Sin cambios. Ejecute con --apply para recalcular desde las áreas.");
    return;
  }

  if (applications.length > 1) {
    console.error("\nHay varios expedientes para este DNI; use la UI por expediente. Abortado.");
    process.exit(1);
  }

  const app = applications[0];
  if (app.affiliateType === "STUDENT" && !allowStudent) {
    console.error("\nExpediente STUDENT: recalcular lo marcaría COMPLETED y dispararía alta de asociado sin pago. Use --allow-student si es intencional. Abortado.");
    process.exit(1);
  }

  const before = app.status;
  const after = await new ApplicationStatusCalculatorService().recalculate(app.id);
  console.log(`\n[aplicado] #${app.id}: ${before} -> ${after}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
