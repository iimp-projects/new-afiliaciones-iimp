import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { Prisma } from "@prisma/client";
import { ApiAuthorizationError } from "@/modules/auth/context/api-authorization";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { QuotaTariffsConfigurationError } from "../Config/QuotaTariffsConfig";
import { QuotaTariffError } from "../Models/QuotaTariff";
import { QuotaTariffSourceError } from "./SieSqlServerTariffSource";

export const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
  Pragma: "no-cache",
  Expires: "0",
};

export function resolveCorrelationId(request: Request): string {
  const incoming = request.headers.get("x-correlation-id")?.trim();
  if (incoming && /^[A-Za-z0-9_-]{8,64}$/.test(incoming)) return incoming;
  return randomUUID();
}

export function enforceRateLimit(userId: number, action: string, limit: number): void {
  const decision = consumeRateLimit(`quota-tariffs:${action}:${userId}`, limit, 60_000);
  if (!decision.allowed) {
    throw new QuotaTariffError(
      "Demasiadas solicitudes. Intenta nuevamente en un minuto.",
      "RATE_LIMITED",
      429,
    );
  }
}

export function jsonError(error: unknown, correlationId: string): NextResponse {
  if (error instanceof ApiAuthorizationError) {
    return errorResponse(error.status === 401 ? "UNAUTHENTICATED" : "FORBIDDEN", error.message, error.status, correlationId);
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
      { status: 400, headers: { ...NO_STORE_HEADERS, "X-Correlation-Id": correlationId } },
    );
  }
  if (error instanceof QuotaTariffError) {
    const headers: Record<string, string> = { ...NO_STORE_HEADERS, "X-Correlation-Id": correlationId };
    if (error.status === 429) headers["Retry-After"] = "60";
    return errorResponse(error.code, error.message, error.status, correlationId, headers);
  }
  if (error instanceof QuotaTariffsConfigurationError) {
    const code = error.code === "WRITE_DISABLED" ? "WRITE_DISABLED" : "FEATURE_DISABLED";
    return errorResponse(code, error.message, 503, correlationId);
  }
  if (error instanceof QuotaTariffSourceError) {
    return errorResponse("SIE_UNAVAILABLE", error.message, 503, correlationId);
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") return errorResponse("CONFLICT", "Ya existe una tarifa con esa clave.", 409, correlationId);
    if (error.code === "P2025") return errorResponse("NOT_FOUND", "La tarifa no existe.", 404, correlationId);
    if (error.code === "P2003") return errorResponse("CONFLICT", "La operación viola una referencia existente.", 409, correlationId);
  }
  console.error("[Quota Tariffs API]", error instanceof Error ? error.name : "unknown");
  return errorResponse("INTERNAL", "No fue posible procesar la solicitud de tarifas.", 500, correlationId);
}

export function errorResponse(
  code: string,
  message: string,
  status: number,
  correlationId: string,
  extraHeaders: Record<string, string> = {},
): NextResponse {
  return NextResponse.json(
    { success: false, outcome: "ERROR", code, message, correlationId },
    { status, headers: { ...NO_STORE_HEADERS, "X-Correlation-Id": correlationId, ...extraHeaders } },
  );
}

export function okResponse<T>(data: T, correlationId: string, status = 200): NextResponse {
  return NextResponse.json(
    { success: true, data },
    { status, headers: { ...NO_STORE_HEADERS, "X-Correlation-Id": correlationId } },
  );
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new QuotaTariffError("El cuerpo JSON no es válido.", "INVALID_INPUT", 400);
  }
}
