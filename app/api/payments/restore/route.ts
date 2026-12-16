import { NextResponse } from "next/server";
import { PaymentRepository } from "@/modules/afiliaciones/payments/Repositories/PaymentRepository";
import { paymentAuthorizationService } from "@/modules/afiliaciones/payments/Services/PaymentAuthorizationService";
import { getNiubizActionCode } from "@/modules/afiliaciones/payments/Services/Niubiz/NiubizActionCodes";
import type { ApplicationStatusData } from "@/modules/afiliaciones/consulta/Models/ApplicationStatus";
import { cookies } from "next/headers";

export async function GET(request: Request) {
  const cookieStore = await cookies();
  const reference = paymentAuthorizationService.verifyRestoreReference(
    new URL(request.url).searchParams.get("payment_restore") ?? undefined,
    cookieStore.get(paymentAuthorizationService.restoreCookieName)?.value,
  );
  if (!reference) return NextResponse.json({ message: "La referencia de pago no es válida o expiró." }, { status: 403 });

  const payment = await new PaymentRepository().findPaymentConfirmationDetails(reference.paymentId);
  if (!payment) return NextResponse.json({ message: "El pago no corresponde a la solicitud." }, { status: 404 });
  if (reference.applicationId == null) {
    if (!reference.personId || payment.personId !== reference.personId || payment.paymentChannel !== "GATEWAY_QUOTA") {
      return NextResponse.json({ message: "El pago no corresponde a la orden de cuotas." }, { status: 404 });
    }
    if (!(["FAILED", "PENDING", "PAID"] as const).includes(payment.status as "FAILED" | "PENDING" | "PAID")) {
      return NextResponse.json({ message: "El estado del pago no puede restaurarse." }, { status: 409 });
    }
    const payload = payment.gatewayPayload && typeof payment.gatewayPayload === "object" && !Array.isArray(payment.gatewayPayload)
      ? payment.gatewayPayload as Record<string, unknown>
      : {};
    const voucher = typeof payload.voucher === "number" ? payload.voucher : payment.quotaDetails?.find((detail) => detail.voucher != null)?.voucher ?? null;
    const institutionalStatus = typeof payload.institutionalStatus === "string" ? payload.institutionalStatus : null;
    const recoveryPending = payment.status === "PAID" && institutionalStatus !== "COVERED";
    const failure = payment.status === "FAILED" ? {
      code: payment.actionCode ?? payment.failureCode ?? null,
      message: getNiubizActionCode(payment.actionCode ?? payment.failureCode)?.userMessage ?? payment.failureReason ?? "La operación fue rechazada por Niubiz.",
    } : null;
    return NextResponse.json({
      quotaPayment: {
        paymentId: payment.id,
        personId: payment.personId,
        status: payment.status,
        totalAmount: payment.totalAmount,
        currency: payment.currency,
        transactionId: payment.transactionId ?? null,
        voucher,
        voucherMode: typeof payload.voucherMode === "string" ? payload.voucherMode : null,
        institutionalStatus,
        recoveryPending,
        failure,
        message: payment.status === "PAID"
          ? recoveryPending
            ? "El cobro fue confirmado por Niubiz. La emisión institucional/cobertura quedó pendiente de recuperación, sin volver a cobrar."
            : "Pago de cuotas confirmado y cobertura financiera aplicada."
          : payment.status === "FAILED"
            ? failure?.message ?? "La operación fue rechazada por Niubiz."
            : "El pago permanece pendiente de confirmación.",
      },
    }, { headers: { "Cache-Control": "no-store" } });
  }
  if (payment.applicationId !== reference.applicationId) return NextResponse.json({ message: "El pago no corresponde a la solicitud." }, { status: 404 });
  if (!(["FAILED", "PENDING", "PAID"] as const).includes(payment.status as "FAILED" | "PENDING" | "PAID")) return NextResponse.json({ message: "El estado del pago no puede restaurarse." }, { status: 409 });

  const action = payment.status === "FAILED" ? getNiubizActionCode(payment.actionCode ?? payment.failureCode) : undefined;
  const application = payment.application;
  if (!application) return NextResponse.json({ message: "El pago no corresponde a una solicitud." }, { status: 404 });
  const person = application.person;
  const fullName = person ? [person.firstName, person.paternalLastName, person.maternalLastName].filter(Boolean).join(" ") : "Postulante";
  const paid = payment.status === "PAID";
  const completedPayment: ApplicationStatusData["completedPayment"] = paid ? {
    id: payment.id,
    status: "PAID",
    amount: Number(payment.totalAmount),
    registrationAmount: payment.registrationAmount,
    membershipFeeAmount: payment.membershipFeeAmount,
    currency: payment.currency,
    gateway: payment.gateway,
    transactionId: payment.transactionId,
    authorizationCode: payment.authorizationCode,
    paymentDate: payment.paymentDate ?? null,
    gatewayTransactionDate: payment.gatewayTransactionDate ?? null,
    cardBrand: payment.cardBrand ?? null,
    maskedCard: payment.maskedCard ?? null,
    cardType: payment.cardType ?? null,
    paymentChannel: payment.paymentChannel ?? null,
    paymentMethod: payment.paymentMethod ?? "UNKNOWN",
    paymentBrand: payment.paymentBrand ?? null,
    traceNumber: payment.traceNumber ?? null,
    billing: payment.billing ? {
      taxId: payment.billing.taxId,
      businessName: payment.billing.businessName,
      billingAddress: payment.billing.billingAddress,
      billingEmail: payment.billing.billingEmail,
      invoice: payment.billing.invoice ? {
        type: payment.billing.invoice.type,
        serie: payment.billing.invoice.serie,
        number: payment.billing.invoice.number,
        issueDate: payment.billing.invoice.issueDate,
        pdfUrl: payment.billing.invoice.pdfUrl,
        xmlUrl: payment.billing.invoice.xmlUrl,
        sunatCdrUrl: payment.billing.invoice.sunatCdrUrl,
      } : null,
    } : null,
  } : null;

  return NextResponse.json({
    application: {
      id: payment.applicationId,
      applicationId: payment.applicationId,
      status: application.status,
      applicationCode: application.applicationCode,
      trackingCode: application.trackingCode,
      documentType: application.documentType,
      documentNumber: application.documentNumber,
      email: application.email,
      phone: application.phone,
      affiliateType: application.affiliateType,
      applicantName: fullName,
      submissionDate: (application.submittedAt ?? application.createdAt).toISOString(),
      draftData: application.draftData,
      areas: { sponsors: { status: "PENDING", approvedCount: 0, requiredCount: 2 }, associates: { status: "PENDING" }, logistics: { status: "PENDING" }, board: { status: "PENDING" }, payment: { status: "PENDING" } },
      completedPayment,
    },
    billingData: payment.billing ? { tipoDocumento: payment.billing.documentType ?? (payment.billing.taxId.length === 11 ? "RUC" : "DNI"), numeroDocumento: payment.billing.taxId, razonSocial: payment.billing.businessName, direccionFiscal: payment.billing.billingAddress ?? "", responsable: fullName, emailFacturacion: payment.billing.billingEmail ?? application.email } : null,
    payment: { id: payment.id, status: payment.status, amount: Number(payment.totalAmount), registrationAmount: payment.registrationAmount, membershipFeeAmount: payment.membershipFeeAmount, currency: payment.currency, paymentDate: payment.paymentDate, transactionId: payment.transactionId, authorizationCode: payment.authorizationCode, cardBrand: payment.cardBrand, cardType: payment.cardType, maskedCard: payment.maskedCard, paymentMethod: payment.paymentMethod ?? "UNKNOWN", paymentBrand: payment.paymentBrand ?? null, traceNumber: payment.traceNumber },
    failure: payment.status === "FAILED" ? { code: payment.actionCode ?? payment.failureCode, message: action?.userMessage ?? payment.failureReason ?? "La operación fue rechazada por Niubiz." } : null,
  }, { headers: { "Cache-Control": "no-store" } });
}
