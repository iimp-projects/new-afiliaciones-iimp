import type { CreatePaymentInput } from "../DTOs/create-payment.schema";
import type { PaymentGatewayResult } from "../Repositories/Interfaces/IPaymentRepository";
import type { PaymentGateway } from "@prisma/client";

export interface PaymentProviderCommand {
  paymentId: number;
  applicationId?: number | null;
  billingData: CreatePaymentInput["billingData"];
  amount: number;
  currency: "PEN";
  customer: {
    email: string;
    firstName?: string;
    lastName?: string;
    clientIp?: string;
    phone?: string;
    personId?: number;
    documentNumber?: string;
    registeredAt?: Date;
    address?: { street?: string; city?: string; state?: string; countryCode?: string; postalCode?: string } | null;
  };
}

export interface PaymentProvider {
  readonly gateway: PaymentGateway;
  assertReady(): void;
  initiate(command: PaymentProviderCommand): Promise<PaymentGatewayResult>;
}
