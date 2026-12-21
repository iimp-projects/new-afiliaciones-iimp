import { createHash, createHmac, randomBytes, timingSafeEqual } from "crypto";
import { prisma } from "@/lib/prisma";
import { getPaymentAuthSecret } from "@/lib/config/env";

const COOKIE_NAME = "iimp_payment_authorization";
const RESTORE_COOKIE_NAME = "iimp_payment_restore";
const CALLBACK_PURPOSE = "payment_callback";
const RESTORE_PURPOSE = "payment_restore";

interface PaymentAuthorizationPayload {
  applicationId: number;
  expiresAt: number;
  purpose: "payment_authorization";
}

export type PaymentReturnPath = "/consulta" | "/intranet/consultar" | "/intranet/mi-cuenta/pagos";
const ALLOWED_RETURN_PATHS: ReadonlyArray<PaymentReturnPath> = ["/consulta", "/intranet/consultar", "/intranet/mi-cuenta/pagos"];

export type PaymentReferenceOptions = {
  personId?: number | null;
  returnPath?: PaymentReturnPath;
};

export interface PaymentCallbackPayload {
  applicationId: number | null;
  personId?: number | null;
  returnPath?: PaymentReturnPath;
  expiresAt: number;
  paymentId: number;
  purpose: typeof CALLBACK_PURPOSE;
  jti: string;
}

export interface PaymentRestorePayload {
  applicationId: number | null;
  personId?: number | null;
  returnPath?: PaymentReturnPath;
  expiresAt: number;
  paymentId: number;
  purpose: typeof RESTORE_PURPOSE;
  sessionHash: string;
}

export class PaymentAuthorizationService {
  get cookieName(): string {
    return COOKIE_NAME;
  }

  get restoreCookieName(): string {
    return RESTORE_COOKIE_NAME;
  }

  create(applicationId: number, ttlSeconds: number): string {
    const payload: PaymentAuthorizationPayload = {
      applicationId,
      expiresAt: Date.now() + ttlSeconds * 1000,
      purpose: "payment_authorization",
    };
    const encodedPayload = Buffer.from(JSON.stringify(payload)).toString("base64url");
    return `${encodedPayload}.${this.sign(encodedPayload, payload.purpose)}`;
  }

  verify(token: string | undefined, applicationId: number): boolean {
    const payload = this.verifyPayload<PaymentAuthorizationPayload>(token, "payment_authorization");
    return payload?.applicationId === applicationId;
  }

  async createCallbackReference(paymentId: number, applicationId: number | null, ttlSeconds: number, options: PaymentReferenceOptions = {}): Promise<string> {
    this.assertReferenceSubject(applicationId, options.personId);
    this.assertReturnPath(options.returnPath);
    const jti = randomBytes(32).toString("base64url");
    const expiresAt = Date.now() + ttlSeconds * 1000;
    const payload: PaymentCallbackPayload = {
      paymentId,
      applicationId,
      ...(options.personId != null ? { personId: options.personId } : {}),
      ...(options.returnPath ? { returnPath: options.returnPath } : {}),
      expiresAt,
      purpose: CALLBACK_PURPOSE,
      jti,
    };
    const encodedPayload = Buffer.from(JSON.stringify(payload)).toString("base64url");
    await prisma.verificationToken.create({
      data: {
        identifier: this.callbackIdentifier(paymentId, applicationId, options.personId),
        token: this.hash(jti),
        expires: new Date(expiresAt),
      },
    });
    return `${encodedPayload}.${this.sign(encodedPayload, CALLBACK_PURPOSE)}`;
  }

  async verifyCallbackReference(token: string | undefined): Promise<PaymentCallbackPayload | null> {
    const payload = this.verifyPayload<PaymentCallbackPayload>(token, CALLBACK_PURPOSE);
    if (!payload || !Number.isInteger(payload.paymentId) || payload.paymentId <= 0 || !payload.jti) return null;
    if (payload.returnPath !== undefined && !ALLOWED_RETURN_PATHS.includes(payload.returnPath)) return null;
    const existing = await prisma.verificationToken.findFirst({
      where: {
        identifier: this.callbackIdentifier(payload.paymentId, payload.applicationId, payload.personId),
        token: this.hash(payload.jti),
        expires: { gt: new Date() },
      },
      select: { token: true },
    });
    return existing ? payload : null;
  }

  async consumeCallbackReference(token: string | undefined): Promise<PaymentCallbackPayload | null> {
    const payload = this.verifyPayload<PaymentCallbackPayload>(token, CALLBACK_PURPOSE);
    if (!payload || !Number.isInteger(payload.paymentId) || payload.paymentId <= 0 || !payload.jti) return null;
    if (payload.returnPath !== undefined && !ALLOWED_RETURN_PATHS.includes(payload.returnPath)) return null;
    const consumed = await prisma.verificationToken.deleteMany({
      where: {
        identifier: this.callbackIdentifier(payload.paymentId, payload.applicationId, payload.personId),
        token: this.hash(payload.jti),
        expires: { gt: new Date() },
      },
    });
    return consumed.count === 1 ? payload : null;
  }

  createRestoreReference(paymentId: number, applicationId: number | null, ttlSeconds: number, options: PaymentReferenceOptions = {}): { reference: string; session: string } {
    this.assertReferenceSubject(applicationId, options.personId);
    this.assertReturnPath(options.returnPath);
    const session = randomBytes(32).toString("base64url");
    const payload: PaymentRestorePayload = {
      paymentId,
      applicationId,
      ...(options.personId != null ? { personId: options.personId } : {}),
      ...(options.returnPath ? { returnPath: options.returnPath } : {}),
      expiresAt: Date.now() + ttlSeconds * 1000,
      purpose: RESTORE_PURPOSE,
      sessionHash: this.hash(session),
    };
    const encodedPayload = Buffer.from(JSON.stringify(payload)).toString("base64url");
    return { reference: `${encodedPayload}.${this.sign(encodedPayload, RESTORE_PURPOSE)}`, session };
  }

  verifyRestoreReference(token: string | undefined, session: string | undefined): PaymentRestorePayload | null {
    const payload = this.verifyPayload<PaymentRestorePayload>(token, RESTORE_PURPOSE);
    if (!payload || !session || !Number.isInteger(payload.paymentId) || payload.paymentId <= 0) return null;
    const received = Buffer.from(this.hash(session));
    const expected = Buffer.from(payload.sessionHash);
    return received.length === expected.length && timingSafeEqual(received, expected) ? payload : null;
  }

  private verifyPayload<T extends { applicationId: number | null; expiresAt: number; purpose: string; personId?: number | null }>(token: string | undefined, purpose: string): T | null {
    if (!token) return null;

    const [encodedPayload, signature, extra] = token.split(".");
    if (!encodedPayload || !signature || extra) return null;

    const expectedSignature = this.sign(encodedPayload, purpose);
    const received = Buffer.from(signature);
    const expected = Buffer.from(expectedSignature);

    if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
      return null;
    }

    try {
      const payload = JSON.parse(
        Buffer.from(encodedPayload, "base64url").toString("utf8"),
      ) as T;

      const validApplication = Number.isInteger(payload.applicationId) && (payload.applicationId as number) > 0;
      const validQuotaSubject = payload.applicationId === null
        && Number.isInteger(payload.personId)
        && (payload.personId as number) > 0;
      return (
        (validApplication || validQuotaSubject) &&
        Number.isFinite(payload.expiresAt) &&
        payload.expiresAt > Date.now() &&
        payload.purpose === purpose
      ) ? payload : null;
    } catch {
      return null;
    }
  }

  private assertReferenceSubject(applicationId: number | null, personId?: number | null): void {
    const validApplication = Number.isInteger(applicationId) && (applicationId as number) > 0;
    const validQuotaSubject = applicationId === null && Number.isInteger(personId) && (personId as number) > 0;
    if (!validApplication && !validQuotaSubject) throw new Error("La referencia de pago requiere applicationId o personId válido.");
  }

  private assertReturnPath(returnPath?: PaymentReturnPath): void {
    if (returnPath !== undefined && !ALLOWED_RETURN_PATHS.includes(returnPath)) {
      throw new Error("El destino de retorno del pago no es válido.");
    }
  }

  private callbackIdentifier(paymentId: number, applicationId: number | null, personId?: number | null): string {
    return `payment-callback:${paymentId}:${applicationId != null ? applicationId : `person-${personId}`}`;
  }

  private hash(value: string): string {
    return createHash("sha256").update(value).digest("hex");
  }

  private sign(value: string, purpose: string): string {
    return createHmac("sha256", this.secret).update(`${purpose}:${value}`).digest("base64url");
  }

  private get secret(): string {
    return getPaymentAuthSecret();
  }
}

export const paymentAuthorizationService = new PaymentAuthorizationService();
