import { prisma } from "@/lib/prisma";

export async function findIntegrationIdByInscription(personId: number, year?: number): Promise<number | null> {
  if (year != null) {
    const coverage = await prisma.manualPaymentCoverage.findFirst({
      where: { personId, concept: "INSCRIPCION", year },
      orderBy: { id: "desc" },
      select: { paymentId: true },
    });
    if (coverage) {
      const payment = await prisma.payment.findUnique({ where: { id: coverage.paymentId }, select: { applicationId: true } });
      if (payment?.applicationId) {
        const integration = await prisma.associateIntegration.findUnique({ where: { applicationId: payment.applicationId }, select: { id: true } });
        if (integration) return integration.id;
      }
    }
  }
  const paidPayments = await prisma.payment.findMany({
    where: { status: "PAID", application: { personId, deletedAt: null } },
    orderBy: [{ paymentDate: "desc" }, { id: "desc" }],
    take: 20,
    select: { applicationId: true, paymentDate: true },
  });
  if (!paidPayments.length) return null;
  const preferred = year != null ? paidPayments.find((payment) => payment.paymentDate?.getUTCFullYear() === year) ?? null : null;
  const applicationIds = [...new Set([preferred?.applicationId, ...paidPayments.map((payment) => payment.applicationId)].filter((value): value is number => value != null))];
  if (!applicationIds.length) return null;
  const integrations = await prisma.associateIntegration.findMany({
    where: { applicationId: { in: applicationIds } },
    select: { id: true, applicationId: true },
    orderBy: { updatedAt: "desc" },
  });
  const selected = preferred ? integrations.find((item) => item.applicationId === preferred.applicationId) ?? integrations[0] : integrations[0];
  return selected?.id ?? null;
}
