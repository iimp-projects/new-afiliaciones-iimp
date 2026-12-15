import { prisma } from "@/lib/prisma";
import { contextService } from "@/modules/auth/context/service";
import { MembershipView } from "@/modules/afiliaciones/portal/Views/AssociatePortalViews";
import { AssociateQuotaPaymentService } from "@/modules/afiliaciones/quotas/Services/AssociateQuotaPaymentService";

export default async function MembershipPage() {
  const user = await contextService.requireAffiliate();
  const person = await prisma.user.findUnique({ where: { id: user.id }, select: { personId: true } });
  let summary: { membershipEnd: string | null; payableCount: number; futureCount: number; blockingCount: number; totalPayable: string } | undefined;
  if (person?.personId) {
    try {
      const preview = await new AssociateQuotaPaymentService().preview(person.personId);
      summary = {
        membershipEnd: preview.membershipEnd,
        payableCount: preview.payableQuotas.length,
        futureCount: preview.classifications.filter((item) => item.reason === "FUTURE_NON_EXIGIBLE" && item.exigible).length,
        blockingCount: preview.blockingDebts.length,
        totalPayable: preview.totalsByCurrency.map((item) => `${item.currency} ${item.amount}`).join(" · "),
      };
    } catch {
      summary = undefined;
    }
  }
  return <MembershipView user={user} summary={summary} />;
}
