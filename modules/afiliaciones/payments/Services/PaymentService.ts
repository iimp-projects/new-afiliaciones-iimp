import { ApplicationStatus, BillingDocumentType, BillingReceiptType, BillingVerificationSource, BillingVerificationStatus, PaymentGateway, PaymentStatus } from "@prisma/client";
import type { CreatePaymentInput } from "../DTOs/create-payment.schema";
import type { AuthorizePaymentInput } from "../DTOs/authorize-payment.schema";
import type { CreatePaymentResponse } from "../Models/PaymentResponse";
import { MockPaymentProvider } from "../Providers/MockPaymentProvider";
import type { PaymentProvider } from "../Providers/PaymentProvider";
import { NiubizPaymentProvider, NiubizProviderConfigurationError, NiubizProviderNotReadyError } from "../Providers/NiubizPaymentProvider";
import { PaymentRepository } from "../Repositories/PaymentRepository";
import type { BillingTraceability, IPaymentRepository, PaymentGatewayResult, PersistedPayment } from "../Repositories/Interfaces/IPaymentRepository";
import { ApplicationStatusCalculatorService } from "../../postulacion/Services/ApplicationStatusCalculatorService";
import { institutionalIncorporationCodeCoordinator } from "../../asociados/Services/InstitutionalIncorporationCodeCoordinator";
import { paymentConfig } from "../Config/PaymentConfig";
import { PaymentAmountResolver } from "./PaymentAmountResolver";
import { paymentAuthorizationService } from "./PaymentAuthorizationService";
import { NiubizAuthorizationHttpError, NiubizAuthorizationNetworkError } from "./Niubiz/NiubizAuthorizationService";
import { NiubizSecurityHttpError, NiubizSecurityNetworkError } from "./Niubiz/NiubizSecurityService";
import { NiubizSessionHttpError } from "./Niubiz/NiubizSessionService";
import { PaymentConfirmationEmailService } from "./PaymentConfirmationEmailService";
import { PaymentSettingsResolver } from "../../../security/system-settings/Services/PaymentSettingsResolver";
import { SystemSettingsError } from "../../../security/system-settings/Services/SystemSettingsService";
import { billingDataSchema, type BillingDataInput } from "../DTOs/billing.schema";
import { isLegalEntityRuc } from "../Rules/BillingDocumentRules";
import { findMissingCardholderData } from "../Rules/CardholderDataRules";
import { ApisNetPeService, type RucLookupResult } from "../../../shared/Services/ApisNetPeService";
import { AssociatesIntegrationService } from "../../associates-integration/Services/AssociatesIntegrationService";
import { AssociateProvisioningService } from "../../asociados/Services/AssociateProvisioningService";
import { FinancialObligationReservationService, ReservationUnavailableError, type ReservationPort } from "../Reservations/FinancialObligationReservationService";
import { getMembershipYear } from "../../associates-integration/Utils/MembershipYear";

export class PaymentServiceError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
}

export class PaymentService {
  constructor(
    private readonly amountResolver = new PaymentAmountResolver(),
    private readonly provider: PaymentProvider = createPaymentProvider(),
    private readonly repository: IPaymentRepository = new PaymentRepository(),
    private readonly statusCalculator: Pick<ApplicationStatusCalculatorService, "recalculate"> = new ApplicationStatusCalculatorService(),
    private readonly authorizationService: Pick<typeof paymentAuthorizationService, "verify" | "createCallbackReference" | "verifyCallbackReference" | "consumeCallbackReference"> = paymentAuthorizationService,
    private readonly isNiubizTest = paymentConfig.provider === "NIUBIZ" && paymentConfig.environment === "TEST",
    private readonly confirmationEmailService: Pick<PaymentConfirmationEmailService, "sendIfNeeded" | "sendIncidentIfNeeded"> = new PaymentConfirmationEmailService(repository),
    private readonly paymentSettingsResolver: Pick<PaymentSettingsResolver, "assertPaymentInitiationAvailable" | "getNiubizCheckoutSettings"> = new PaymentSettingsResolver(),
    private readonly rucLookup: Pick<ApisNetPeService, "getRuc"> = new ApisNetPeService(),
    private readonly associatesIntegrationService: Pick<AssociatesIntegrationService, "prepareActivePayment" | "processAfterCommit"> = new AssociatesIntegrationService(),
    private readonly reservations: ReservationPort = new FinancialObligationReservationService(),
  ) {}

  async initiate(input: CreatePaymentInput, authorization: string | undefined, clientIp?: string): Promise<CreatePaymentResponse> {
    if (!this.authorizationService.verify(authorization, input.applicationId)) throw new PaymentServiceError("La autorización temporal de pago no es válida o expiró.", 403, "PAYMENT_AUTH_INVALID_OR_EXPIRED");
    this.assertCheckoutRequirementsAccepted(input);
    const applicationForBilling = await this.repository.findApplicationById(input.applicationId);
    this.assertCardholderDataComplete(applicationForBilling);
    const resolvedBilling = await this.resolveBillingData(input.billingData, applicationForBilling?.documentNumber);
    const billingData = resolvedBilling.billingData;
    const provider = await this.getInitiationProvider();
    this.assertProviderReady(provider);
    const startedPayment = await this.repository.withTransaction(async (tx) => {
      const application = await this.repository.findApplicationById(input.applicationId, tx);
      this.assertPaymentEligible(application);
      const activePayment = await this.repository.findActivePayment(input.applicationId, tx);
      if (activePayment && this.canResumeNiubizTestPayment(activePayment)) return { payment: activePayment, application, resumed: true };
      if (activePayment) throw new PaymentServiceError("Ya existe un pago pendiente para esta postulación.", 409);
      await this.assertPaymentInitiationAvailable();
      const amount = await this.resolveAmount();
      const payment = await this.repository.createPendingPayment({ applicationId: input.applicationId, billingData, billingTraceability: resolvedBilling.billingTraceability, gateway: provider.gateway, ...amount }, tx);
      const year = getMembershipYear(new Date());
      let reservation;
      try {
        reservation = await this.reservations.reserve({
          documentType: application.documentType,
          documentNumber: application.documentNumber,
          personId: application.personId,
          obligations: [
            ...(amount.registrationAmount > 0 ? [{ concept: "INSCRIPCION" as const, year, currency: amount.currency }] : []),
            ...(amount.membershipFeeAmount > 0 ? [{ concept: "CUOTA" as const, year, currency: amount.currency }] : []),
          ],
          kind: "GATEWAY_ORDER",
          ownerType: "PAYMENT",
          ownerRef: String(payment.id),
        }, tx);
      } catch (error) {
        if (error instanceof ReservationUnavailableError) throw new PaymentServiceError("No se pudo verificar la disponibilidad de la obligación. Intente nuevamente.", 503, "PAYMENT_RESERVATION_UNAVAILABLE");
        throw error;
      }
      if (!reservation.ok) throw new PaymentServiceError("Una cuota de esta postulación ya tiene un voucher o pago en curso.", 409, "PAYMENT_OBLIGATION_RESERVED");
      return { payment, application, resumed: false };
    });

    const { payment, application, resumed } = startedPayment;
    let providerResult: PaymentGatewayResult;
    try {
      providerResult = await this.initiateWithProvider(provider, {
        paymentId: payment.id,
        applicationId: payment.applicationId,
        billingData,
        amount: payment.totalAmount,
        currency: payment.currency,
        customer: {
          email: application.email,
          ...(application.person?.firstName ? { firstName: application.person.firstName } : {}),
          ...(application.person?.paternalLastName ? { lastName: application.person.paternalLastName } : {}),
          ...(clientIp ? { clientIp } : {}),
          ...(application.phone ? { phone: application.phone } : {}),
          ...(application.personId ? { personId: application.personId } : {}),
          ...(application.person?.createdAt ? { registeredAt: application.person.createdAt } : {}),
          ...(application.documentNumber ? { documentNumber: application.documentNumber } : {}),
          ...(application.person?.address ? { address: { street: application.person.address.street, city: application.person.address.city, state: application.person.address.state, countryCode: application.person.address.countryCode, postalCode: application.person.address.postalCode ?? undefined } } : {}),
        },
      });
    } catch (error) {
      await this.releaseFailedInitiation(payment.id);
      throw error;
    }
    const updatedPayment = resumed && providerResult.status === PaymentStatus.PENDING ? payment : await this.persistPaymentResult(payment, providerResult);
    const responseProviderResult = providerResult.checkout
      ? { ...providerResult, checkout: { ...providerResult.checkout, callbackUrl: await this.withCallbackReference(providerResult.checkout.callbackUrl, payment) } }
      : providerResult;
    return this.toResponse(updatedPayment, responseProviderResult);
  }

  private async initiateWithProvider(provider: PaymentProvider, command: Parameters<PaymentProvider["initiate"]>[0]): Promise<PaymentGatewayResult> {
    try {
      return await provider.initiate(command);
    } catch (error) {
      if (error instanceof NiubizProviderConfigurationError || error instanceof NiubizProviderNotReadyError) {
        console.error("[PAYMENTS] No se pudo iniciar la sesión Niubiz.", { errorName: error.name, errorMessage: error.message });
        throw new PaymentServiceError("La pasarela de pago no está disponible en este momento. Intenta nuevamente más tarde.", 503);
      }
      if (error instanceof NiubizSecurityHttpError || error instanceof NiubizSecurityNetworkError || error instanceof NiubizSessionHttpError) {
        console.error("[PAYMENTS] Falló la preparación de la sesión Niubiz.", {
          errorName: error.name,
          ...("status" in error ? { httpStatus: error.status } : {}),
        });
        throw new PaymentServiceError("No se pudo iniciar la sesión de pago Niubiz. Intenta nuevamente más tarde.", 503, "PAYMENT_NIUBIZ_UNAVAILABLE");
      }
      throw error;
    }
  }

  private async notifyPaymentResult(payment: PersistedPayment): Promise<void> {
    try {
      if (payment.status === PaymentStatus.PAID) await this.confirmationEmailService.sendIfNeeded(payment.id);
      else if (payment.status === PaymentStatus.FAILED) await this.confirmationEmailService.sendIncidentIfNeeded(payment.id);
    } catch (error) {
      console.error("[PAYMENTS] No se pudo enviar la notificación del pago.", {
        paymentId: payment.id,
        status: payment.status,
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
    }
  }

  private async releaseFailedInitiation(paymentId: number): Promise<void> {
    try {
      await this.repository.updatePaymentResult(paymentId, {
        status: PaymentStatus.FAILED,
        failureCode: "PAYMENT_INITIATION_FAILED",
        failureReason: "No se pudo iniciar la sesión de pago.",
      });
    } catch (error) {
      console.error("[PAYMENTS] No se pudo liberar el pago tras fallar el inicio.", {
        paymentId,
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
    }
  }

  private async resolveBillingData(input: BillingDataInput, authorizedDocumentNumber?: string): Promise<{ billingData: BillingDataInput; billingTraceability: BillingTraceability }> {
    const parsed = billingDataSchema.safeParse(input);
    if (!parsed.success) throw new PaymentServiceError("Los datos de facturación no son válidos.", 422);
    const billingData = parsed.data;
    const documentType = billingData.tipoDocumento as BillingDocumentType;
    const receiptType = documentType === BillingDocumentType.RUC ? BillingReceiptType.FACTURA : BillingReceiptType.BOLETA;
    const manual = { documentType, receiptType, billingContact: billingData.responsable, verificationSource: BillingVerificationSource.MANUAL, verificationStatus: BillingVerificationStatus.NOT_VERIFIED } satisfies BillingTraceability;
    if (documentType !== BillingDocumentType.RUC) {
      const isAuthorized = billingData.numeroDocumento === authorizedDocumentNumber;
      return { billingData, billingTraceability: isAuthorized ? { ...manual, verificationSource: BillingVerificationSource.PERSON_DATA, verificationStatus: BillingVerificationStatus.VERIFIED } : manual };
    }
    if (!isLegalEntityRuc(billingData.numeroDocumento)) return { billingData, billingTraceability: manual };
    const lookup: RucLookupResult = await this.rucLookup.getRuc(billingData.numeroDocumento);
    if (lookup.status === "SERVICE_ERROR") throw new PaymentServiceError("No se pudo verificar el RUC con SUNAT. Intente nuevamente.", 502);
    if (lookup.status === "NOT_FOUND") return { billingData, billingTraceability: manual };
    if (billingData.razonSocial.trim() !== lookup.data.razonSocial.trim() || billingData.direccionFiscal.trim() !== (lookup.data.direccion || "").trim()) throw new PaymentServiceError("Los datos oficiales del RUC no coinciden con SUNAT.", 422);
    const officialBilling = { ...billingData, razonSocial: lookup.data.razonSocial, direccionFiscal: lookup.data.direccion || "" };
    return { billingData: officialBilling, billingTraceability: { documentType, receiptType, billingContact: billingData.responsable, verificationSource: BillingVerificationSource.SUNAT, verificationStatus: BillingVerificationStatus.VERIFIED, verifiedBusinessName: lookup.data.razonSocial, verifiedBillingAddress: lookup.data.direccion || undefined, verifiedTaxStatus: lookup.data.estado || undefined, verifiedTaxCondition: lookup.data.condicion || undefined, verifiedAt: new Date() } };
  }

  async authorize(input: AuthorizePaymentInput, authorization: string | undefined): Promise<PersistedPayment> {
    if (!this.authorizationService.verify(authorization, input.applicationId)) throw new PaymentServiceError("La autorización temporal de pago no es válida o expiró.", 403);
    return this.authorizeNiubizPayment(await this.repository.findPaymentByIdForApplication(input.paymentId, input.applicationId), input.transactionToken);
  }

  async authorizeFromCallback(callbackReference: string | undefined, transactionToken: string, paymentChannel?: string): Promise<PersistedPayment> {
    const reference = await this.authorizationService.verifyCallbackReference(callbackReference);
    if (!reference || reference.applicationId == null) throw new PaymentServiceError("La referencia temporal del Checkout no es válida o expiró.", 403);
    const payment = await this.authorizeNiubizPayment(
      await this.repository.findPaymentByIdForApplication(reference.paymentId, reference.applicationId),
      transactionToken,
      paymentChannel,
    );
    // Consumir solo tras un resultado terminal. Si el proveedor queda incierto,
    // authorizeNiubizPayment lanza y la referencia permanece para un reintento legítimo.
    await this.authorizationService.consumeCallbackReference(callbackReference);
    return payment;
  }

  private async authorizeNiubizPayment(payment: PersistedPayment | null, transactionToken: string, paymentChannel?: string): Promise<PersistedPayment> {
    if (!payment) throw new PaymentServiceError("El pago no existe para esta postulación.", 404);
    if (payment.gateway !== PaymentGateway.NIUBIZ) throw new PaymentServiceError("El pago no corresponde a Niubiz.", 409);
    if (payment.status === PaymentStatus.PAID) {
      await this.confirmationEmailService.sendIfNeeded(payment.id);
      return payment;
    }
    if (payment.status !== PaymentStatus.PENDING) throw new PaymentServiceError("El pago ya está siendo procesado o no puede autorizarse.", 409);
    if (!(this.provider instanceof NiubizPaymentProvider)) throw new PaymentServiceError("Niubiz no está seleccionado como proveedor de pago.", 409);
    try {
      this.provider.assertAuthorizationReady();
    } catch (error) {
      if (error instanceof NiubizProviderConfigurationError) throw new PaymentServiceError(error.message, 503);
      throw error;
    }
    const claimedPayment = await this.repository.claimPendingNiubizPayment(payment.id);
    if (!claimedPayment) throw new PaymentServiceError("El pago ya está siendo procesado o no puede autorizarse.", 409);

    try {
      const { result } = await this.provider.authorize({ paymentId: claimedPayment.id, applicationId: claimedPayment.applicationId, amount: claimedPayment.totalAmount, currency: claimedPayment.currency }, transactionToken, paymentChannel);
      this.assertGatewayResultMatchesPayment(claimedPayment, result);
      const persistedPayment = await this.persistPaymentResult(claimedPayment, result);
      await this.notifyPaymentResult(persistedPayment);
      return persistedPayment;
    } catch (error) {
      if (error instanceof NiubizAuthorizationHttpError && error.response) {
        const result = this.provider.mapAuthorizationResponse(error.response, paymentChannel, error.status);
        this.assertGatewayResultMatchesPayment(claimedPayment, result);
        if (result.status === PaymentStatus.FAILED) {
          const persistedPayment = await this.persistPaymentResult(claimedPayment, result);
          await this.notifyPaymentResult(persistedPayment);
          return persistedPayment;
        }
      }
      await this.repository.updatePaymentResult(claimedPayment.id, { status: PaymentStatus.PENDING });
      if (error instanceof NiubizAuthorizationHttpError || error instanceof NiubizAuthorizationNetworkError) {
        throw new PaymentServiceError("No se pudo confirmar la autorización Niubiz; el pago permanece pendiente.", 502);
      }
      throw new PaymentServiceError("No se pudo confirmar la autorización Niubiz; el pago permanece pendiente.", 502);
    }
  }

  private async persistPaymentResult(payment: PersistedPayment, result: PaymentGatewayResult): Promise<PersistedPayment> {
    const persisted = await this.repository.withTransaction(async (tx) => {
      const updated = await this.repository.updatePaymentResult(payment.id, result, tx);
      // PAID conserva la protección (CONFIRMED) hasta que SIE confirme Facturado;
      // FAILED (rechazo definitivo) libera porque no hubo cobro.
      if (updated.status === PaymentStatus.PAID) {
        await this.reservations.markConfirmed("PAYMENT", String(payment.id), tx);
      } else if (updated.status === PaymentStatus.FAILED) {
        await this.reservations.release("PAYMENT", String(payment.id), tx);
      }
      if (updated.status !== PaymentStatus.PAID || updated.applicationId == null) return { updated };
      let recalculatedIntegrationId: number | undefined;
      await this.statusCalculator.recalculate(updated.applicationId, tx, (integrationId) => { recalculatedIntegrationId = integrationId; });
      const source = await this.repository.findActivePaymentIntegrationSource(updated.id, tx);
      const integration = source ? await this.associatesIntegrationService.prepareActivePayment(source, tx) : null;
      return { updated, integrationId: recalculatedIntegrationId ?? integration?.id };
    });
    if (persisted.updated.applicationId != null) {
      await institutionalIncorporationCodeCoordinator.ensureCodeForCompletedApplication(persisted.updated.applicationId, {
        sourceEvent: "PAYMENT_CONFIRMATION",
      });
    }
    if (persisted.integrationId) {
      try { await this.associatesIntegrationService.processAfterCommit(persisted.integrationId); }
      catch (error) { console.error("[PAYMENT_POST_COMMIT] Falló el procesamiento de integración.", { paymentId: persisted.updated.id, applicationId: persisted.updated.applicationId, phase: "ASSOCIATE_INTEGRATION", errorName: error instanceof Error ? error.name : "UnknownError" }); }
    }
    if (persisted.updated.status === PaymentStatus.PAID && persisted.updated.applicationId != null) {
      try { await new AssociateProvisioningService().provisionCompletedApplication(persisted.updated.applicationId); }
      catch (error) {
        const details = error instanceof Error
          ? { errorName: error.name, errorMessage: error.message, errorCode: "code" in error && typeof error.code === "string" ? error.code : undefined }
          : { errorName: "UnknownError" };
        console.error("[PAYMENT_POST_COMMIT] Associate provisioning failed.", { paymentId: persisted.updated.id, applicationId: persisted.updated.applicationId, phase: "ASSOCIATE_PROVISIONING", ...details });
      }
    }
    return persisted.updated;
  }

  private assertGatewayResultMatchesPayment(payment: PersistedPayment, result: PaymentGatewayResult & { gatewayAmount?: number; gatewayCurrency?: string; gatewayPurchaseNumber?: string }): void {
    if (result.status !== PaymentStatus.PAID) return;
    const amountMatches = typeof result.gatewayAmount === "number" && Math.abs(result.gatewayAmount - payment.totalAmount) < 0.001;
    const currencyMatches = result.gatewayCurrency === payment.currency;
    const purchaseMatches = result.gatewayPurchaseNumber === String(payment.id);
    if (!amountMatches || !currencyMatches || !purchaseMatches) {
      throw new PaymentServiceError("La respuesta del proveedor no coincide con la orden persistida.", 502);
    }
  }

  private async withCallbackReference(callbackUrl: string, payment: PersistedPayment): Promise<string> {
    if (payment.applicationId == null) throw new PaymentServiceError("El pago no pertenece a una postulación.", 409);
    const url = new URL(callbackUrl);
    url.searchParams.set("payment_callback", await this.authorizationService.createCallbackReference(payment.id, payment.applicationId, paymentConfig.authorizationTtlSeconds));
    return url.toString();
  }

  private assertCheckoutRequirementsAccepted(input: CreatePaymentInput): void {
    if (input.billingConfirmed !== true) throw new PaymentServiceError("Debes confirmar los datos de facturación antes de continuar.", 422, "PAYMENT_BILLING_NOT_CONFIRMED");
    if (input.termsAccepted !== true) throw new PaymentServiceError("Debes aceptar los Términos y Condiciones antes de continuar.", 422, "PAYMENT_TERMS_NOT_ACCEPTED");
    if (input.majorityAccepted !== true) throw new PaymentServiceError("Debes confirmar que eres mayor de edad antes de continuar.", 422, "PAYMENT_MAJORITY_NOT_CONFIRMED");
  }

  private assertCardholderDataComplete(application: Awaited<ReturnType<IPaymentRepository["findApplicationById"]>>): void {
    if (application === null || this.provider.gateway !== PaymentGateway.NIUBIZ || paymentConfig.allowCardholderFallback) return;
    const missing = findMissingCardholderData({
      email: application.email,
      phone: application.phone,
      personId: application.personId,
      documentNumber: application.documentNumber,
      address: application.person?.address ?? null,
    });
    if (missing.length === 0) return;
    const labels = missing.map((item) => item.label);
    const list = labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(", ")} y ${labels[labels.length - 1]}`;
    throw new PaymentServiceError(
      `Completa tus datos personales antes de continuar con el pago. ${labels.length === 1 ? "Falta" : "Faltan"}: ${list}.`,
      422,
      "PAYMENT_CARDHOLDER_DATA_INCOMPLETE",
    );
  }

  private assertPaymentEligible(application: Awaited<ReturnType<IPaymentRepository["findApplicationById"]>>): asserts application is NonNullable<typeof application> {
    if (!application) throw new PaymentServiceError("La postulación no existe.", 404);
    if (application.deletedAt) throw new PaymentServiceError("La postulación no está disponible para pago.", 409);
    if (application.status !== ApplicationStatus.READY_FOR_PAYMENT) throw new PaymentServiceError("La postulación no está apta para pago.", 409);
  }

  private canResumeNiubizTestPayment(payment: PersistedPayment): boolean {
    return this.isNiubizTest && this.provider.gateway === PaymentGateway.NIUBIZ && payment.gateway === PaymentGateway.NIUBIZ && payment.status === PaymentStatus.PENDING;
  }

  private async getInitiationProvider(): Promise<PaymentProvider> {
    if (!(this.provider instanceof NiubizPaymentProvider)) return this.provider;
    let settings: Awaited<ReturnType<PaymentSettingsResolver["getNiubizCheckoutSettings"]>>;
    try {
      settings = await this.paymentSettingsResolver.getNiubizCheckoutSettings();
    } catch (error) {
      if (error instanceof SystemSettingsError) throw new PaymentServiceError(error.message, 503);
      throw error;
    }
    return this.provider.withCheckoutSettings(settings);
  }

  private async resolveAmount() {
    try {
      return await this.amountResolver.resolve();
    } catch (error) {
      if (error instanceof SystemSettingsError) throw new PaymentServiceError(error.message, 503);
      throw error;
    }
  }

  private async assertPaymentInitiationAvailable(): Promise<void> {
    try { await this.paymentSettingsResolver.assertPaymentInitiationAvailable(); }
    catch (error) {
      if (error instanceof Error && "status" in error && typeof error.status === "number") throw new PaymentServiceError(error.message, error.status);
      throw error;
    }
  }

  private assertProviderReady(provider: PaymentProvider): void {
    try { provider.assertReady(); }
    catch (error) {
      if (error instanceof NiubizProviderConfigurationError || error instanceof NiubizProviderNotReadyError) {
        console.error("[PAYMENTS] Niubiz no está listo para iniciar sesión.", { errorName: error.name, errorMessage: error.message });
        throw new PaymentServiceError("La pasarela de pago no está disponible en este momento. Intenta nuevamente más tarde.", 503);
      }
      throw error;
    }
  }

  private toResponse(payment: PersistedPayment, providerResult: Awaited<ReturnType<PaymentProvider["initiate"]>>): CreatePaymentResponse {
    const messages = {
      PAID: "Pago aprobado por el simulador y registrado para pruebas.",
      FAILED: "Pago rechazado por el simulador. El intento quedó registrado.",
      PENDING: providerResult.checkout ? "Sesión Niubiz creada. Complete el Checkout para continuar." : "Pago pendiente en el simulador. El intento quedó registrado.",
    } as const;
    return { success: payment.status !== PaymentStatus.FAILED, paymentId: payment.id, status: payment.status as CreatePaymentResponse["status"], transactionId: providerResult.transactionId, authorizationCode: providerResult.authorizationCode, responseCode: providerResult.responseCode, amount: payment.totalAmount, registrationAmount: payment.registrationAmount, membershipFeeAmount: payment.membershipFeeAmount, currency: payment.currency, checkout: providerResult.checkout, ...(providerResult.diagnostic ? { diagnostic: providerResult.diagnostic } : {}), message: messages[payment.status as keyof typeof messages] };
  }
}

function createPaymentProvider(): PaymentProvider {
  return paymentConfig.provider === "NIUBIZ" ? new NiubizPaymentProvider(paymentConfig.niubiz, paymentConfig.environment) : new MockPaymentProvider(paymentConfig.mockScenario);
}

export const paymentService = new PaymentService();
