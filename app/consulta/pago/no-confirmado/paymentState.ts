export function isMatchingFailedPayment(
  payment: { applicationId: number | null; status: string } | null,
  reference: { applicationId: number | null } | null,
): boolean {
  return payment !== null && reference !== null && reference.applicationId != null && payment.applicationId === reference.applicationId && payment.status === "FAILED";
}
