import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { Prisma } from "@prisma/client";
import { ApiAuthorizationError } from "@/modules/auth/context/api-authorization";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { QuotaFinancialConfigurationError } from "../Config/QuotaFinancialConfig";
import { QuotaSourceConfigurationError } from "../Config/QuotaSourceConfig";
import { QuotaDomainError } from "../Models/QuotaErrors";

export const FINANCIAL_NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
  Pragma: "no-cache",
  Expires: "0",
};

export function resolveFinancialCorrelationId(request: Request): string {
  const incoming = request.headers.get("x-correlation-id")?.trim();
  if (incoming && /^[A-Za-z0-9_-]{8,64}$/.test(incoming)) return incoming;
  return randomUUID();
}

export class QuotaFinancialApiError extends Error {
  public constructor(message: string, public readonly code: string, public readonly status: number) {
    super(message);
    this.name = "QuotaFinancialApiError";
  }
}

export function enforceFinancialRateLimit(userId: number, action: string, limit: number): void {
  const decision = consumeRateLimit(`quota-financial:${action}:${userId}`, limit, 60_000);
  if (!decision.allowed) {
    throw new QuotaFinancialApiError("Demasiadas solicitudes. Intenta nuevamente en un minuto.", "RATE_LIMITED", 429);
  }
}

export async function readFinancialJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new QuotaDomainError("INVALID_FINANCIAL_PAYLOAD", "El cuerpo JSON no es válido.");
  }
}

export function financialOk<T>(data: T, correlationId: string, status = 200): NextResponse {
  return NextResponse.json(
    { success: true, data },
    { status, headers: { ...FINANCIAL_NO_STORE_HEADERS, "X-Correlation-Id": correlationId } },
  );
}

export function financialError(error: unknown, correlationId: string): NextResponse {
  const headers = { ...FINANCIAL_NO_STORE_HEADERS, "X-Correlation-Id": correlationId };
  if (error instanceof ApiAuthorizationError) {
    return NextResponse.json(
      { success: false, outcome: "ERROR", code: error.status === 401 ? "UNAUTHENTICATED" : "FORBIDDEN", message: error.message, correlationId },
      { status: error.status, headers },
    );
  }
  if (error instanceof ZodError) {
    return NextResponse.json(
      {
        success: false,
        outcome: "ERROR",
        code: "INVALID_INPUT",
        message: "La solicitud contiene datos inválidos.",
        details: error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
        correlationId,
      },
      { status: 400, headers },
    );
  }
  if (error instanceof QuotaFinancialApiError) {
    return NextResponse.json(
      { success: false, outcome: "ERROR", code: error.code, message: error.message, correlationId },
      { status: error.status, headers: error.status === 429 ? { ...headers, "Retry-After": "60" } : headers },
    );
  }
  if (error instanceof QuotaFinancialConfigurationError) {
    return NextResponse.json(
      { success: false, outcome: "ERROR", code: error.code === "BACKFILL_DISABLED" ? "BACKFILL_DISABLED" : "FEATURE_DISABLED", message: error.message, correlationId },
      { status: 503, headers },
    );
  }
  if (error instanceof QuotaSourceConfigurationError) {
    return NextResponse.json(
      { success: false, outcome: "ERROR", code: error.code === "INVALID" ? "CONFIGURATION_ERROR" : error.code, message: error.message, correlationId },
      { status: error.code === "INVALID" ? 500 : 503, headers },
    );
  }
  if (error instanceof QuotaDomainError) {
    const status = error.code === "QUOTA_NOT_FOUND" ? 404 : error.code === "IDENTITY_CONFLICT" || error.code === "AMBIGUOUS_QUOTA_IDENTITY" || error.code === "PERSON_MISMATCH" ? 409 : 400;
    return NextResponse.json({ success: false, outcome: "ERROR", code: error.code, message: error.message, correlationId }, { status, headers });
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") return NextResponse.json({ success: false, outcome: "ERROR", code: "CONFLICT", message: "La operación generaría un duplicado.", correlationId }, { status: 409, headers });
    if (error.code === "P2025") return NextResponse.json({ success: false, outcome: "ERROR", code: "NOT_FOUND", message: "El registro no existe.", correlationId }, { status: 404, headers });
  }
  console.error("[Quota Financial API]", error instanceof Error ? error.name : "unknown");
  return NextResponse.json({ success: false, outcome: "ERROR", code: "INTERNAL", message: "No fue posible procesar la solicitud financiera.", correlationId }, { status: 500, headers });
}
