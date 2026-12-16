import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  authorizeFromCallback: vi.fn(),
  createRestoreReference: vi.fn(),
  verifyCallbackReference: vi.fn(),
  quotaAuthorizeFromCallback: vi.fn(),
  createQuotaProvider: vi.fn(() => ({})),
}));

vi.mock("@/modules/afiliaciones/quotas/Services/AssociateQuotaGatewayService", () => ({
  AssociateQuotaGatewayService: class {
    authorizeFromCallback = mocks.quotaAuthorizeFromCallback;
  },
  QuotaGatewayError: class QuotaGatewayError extends Error {
    constructor(message: string, public readonly code: string, public readonly status: number) { super(message); }
  },
  createQuotaGatewayProvider: mocks.createQuotaProvider,
}));

vi.mock("@/modules/afiliaciones/payments/Services/PaymentService", () => ({
  paymentService: { authorizeFromCallback: mocks.authorizeFromCallback },
  PaymentServiceError: class PaymentServiceError extends Error {
    constructor(message: string, public readonly status: number) { super(message); }
  },
}));
vi.mock("@/modules/afiliaciones/payments/Services/PaymentAuthorizationService", () => ({
  paymentAuthorizationService: {
    createRestoreReference: mocks.createRestoreReference,
    verifyCallbackReference: mocks.verifyCallbackReference,
    restoreCookieName: "payment_restore_session",
  },
}));
vi.mock("@/modules/afiliaciones/payments/Config/PaymentConfig", () => ({
  paymentConfig: { authorizationTtlSeconds: 600 },
}));

import { noConfirmationRedirect, POST } from "./route";

describe("Niubiz callback fallback redirect", () => {
  it("does not reflect an untrusted callback reference", () => {
    const response = noConfirmationRedirect(new Request("http://localhost:3000/api/payments/niubiz/callback?payment_callback=signed-reference"));

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toContain("/consulta/pago/no-confirmado");
    expect(response.headers.get("location")).not.toContain("signed-reference");
  });

  it("renders the generic no-confirmed route when no callback reference exists", () => {
    const response = noConfirmationRedirect(new Request("http://localhost:3000/api/payments/niubiz/callback"));

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toContain("/consulta/pago/no-confirmado");
  });
});

describe("Niubiz callback redirects use the canonical base URL", () => {
  const QA_URL = "https://afiliaciones-qa.iimp.org.pe";

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", QA_URL);
    mocks.createRestoreReference.mockReturnValue({ reference: "ref-123", session: "session-123" });
    mocks.verifyCallbackReference.mockResolvedValue(null);
  });

  it("redirige un callback GATEWAY_QUOTA al destino permitido con restauración segura", async () => {
    mocks.verifyCallbackReference.mockResolvedValue({
      paymentId: 88,
      applicationId: null,
      personId: 7,
      returnPath: "/intranet/consultar",
      purpose: "payment_callback",
      jti: "quota-jti",
      expiresAt: Date.now() + 60_000,
    });
    mocks.quotaAuthorizeFromCallback.mockResolvedValue({
      result: { outcome: "PAID", paymentId: 88, personId: 7 },
      reference: { paymentId: 88, applicationId: null, personId: 7, returnPath: "/intranet/consultar" },
    });
    mocks.createRestoreReference.mockReturnValueOnce({ reference: "quota-restore", session: "quota-session" });
    const formData = new FormData();
    formData.set("transactionToken", "A".repeat(32));
    formData.set("channel", "web");
    const request = new NextRequest("https://0.0.0.0:3000/api/payments/niubiz/callback", { method: "POST", body: formData });
    const response = await POST(request);

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`${QA_URL}/intranet/consultar?payment_restore=quota-restore`);
    expect(response.headers.get("set-cookie")).toContain("payment_restore_session=quota-session");
    expect(mocks.createRestoreReference).toHaveBeenCalledWith(88, null, 600, { personId: 7, returnPath: "/intranet/consultar" });
    expect(mocks.authorizeFromCallback).not.toHaveBeenCalled();
  });

  it("no-confirmado usa la URL pública canónica (nunca 0.0.0.0)", () => {
    const response = noConfirmationRedirect(new Request("https://0.0.0.0:3000/api/payments/niubiz/callback"));
    const location = response.headers.get("location") ?? "";
    expect(location).toBe(`${QA_URL}/consulta/pago/no-confirmado`);
    expect(location).not.toContain("0.0.0.0");
  });

  it("redirige a /consulta tras pago exitoso usando la URL pública canónica", async () => {
    mocks.authorizeFromCallback.mockResolvedValue({ status: "PAID", id: 1, applicationId: 2 });
    const formData = new FormData();
    formData.set("transactionToken", "A".repeat(32));
    formData.set("channel", "web");
    const request = new NextRequest("https://0.0.0.0:3000/api/payments/niubiz/callback", { method: "POST", body: formData });
    const response = await POST(request);
    const location = response.headers.get("location") ?? "";
    expect(location).toBe(`${QA_URL}/consulta?payment_restore=ref-123`);
    expect(location).not.toContain("0.0.0.0");
  });

  it("restaura un rechazo terminal dentro de /consulta", async () => {
    mocks.authorizeFromCallback.mockResolvedValue({ status: "FAILED", id: 1, applicationId: 2 });
    const formData = new FormData();
    formData.set("transactionToken", "A".repeat(32));
    formData.set("channel", "web");
    const request = new NextRequest("https://0.0.0.0:3000/api/payments/niubiz/callback", { method: "POST", body: formData });

    const response = await POST(request);

    expect(response.headers.get("location")).toBe(`${QA_URL}/consulta?payment_restore=ref-123`);
    expect(response.headers.get("set-cookie")).toContain("payment_restore_session=session-123");
    expect(response.headers.get("set-cookie")).toContain("HttpOnly");
  });

  it("conserva no-confirmado cuando el callback termina con un error incierto", async () => {
    mocks.authorizeFromCallback.mockRejectedValue(new Error("timeout"));
    const formData = new FormData();
    formData.set("transactionToken", "A".repeat(32));
    formData.set("channel", "web");
    const request = new NextRequest("https://0.0.0.0:3000/api/payments/niubiz/callback", { method: "POST", body: formData });

    const response = await POST(request);

    expect(response.headers.get("location")).toBe(`${QA_URL}/consulta/pago/no-confirmado`);
  });

  it.each(["PENDING", "PROCESSING"] as const)("conserva no-confirmado para un resultado %s", async (status) => {
    mocks.authorizeFromCallback.mockResolvedValue({ status, id: 1, applicationId: 2 });
    const formData = new FormData();
    formData.set("transactionToken", "A".repeat(32));
    formData.set("channel", "web");
    const request = new NextRequest("https://0.0.0.0:3000/api/payments/niubiz/callback", { method: "POST", body: formData });

    const response = await POST(request);

    expect(response.headers.get("location")).toBe(`${QA_URL}/consulta/pago/no-confirmado?payment_restore=ref-123`);
  });

  it("redirige a no-confirmado cuando el callback no trae token válido", async () => {
    const formData = new FormData();
    formData.set("transactionToken", "bad");
    formData.set("channel", "web");
    const request = new NextRequest("https://0.0.0.0:3000/api/payments/niubiz/callback", { method: "POST", body: formData });
    const response = await POST(request);
    const location = response.headers.get("location") ?? "";
    expect(location).toBe(`${QA_URL}/consulta/pago/no-confirmado`);
    expect(location).not.toContain("0.0.0.0");
  });
});
