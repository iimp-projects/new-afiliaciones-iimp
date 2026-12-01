import type { SiePersonLookupConfig } from "../Config/SiePersonLookupConfig";
import {
  SiePersonLookupError,
  type SiePersonLookupRequest,
  type SiePersonLookupResponse,
} from "../Models/SiePersonLookup";
import {
  siePersonLookupRequestSchema,
  siePersonLookupResponseSchema,
} from "../Schemas/SiePersonLookupSchemas";

type FetchLike = typeof fetch;
type TokenCacheEntry = { token: string; expiresAt: number };
type LookupOptions = { correlationId?: string };

const MAX_RETRIES = 2;
const TOKEN_SAFETY_WINDOW_MS = 30_000;
const MAX_RATE_LIMIT_WAIT_MS = 2_000;
const RETRY_DELAYS_MS = [500, 1_500];

const tokenCache = new Map<string, TokenCacheEntry>();
const tokenInFlight = new Map<string, Promise<string>>();

export function resetSiePersonTokenCacheForTests(): void {
  tokenCache.clear();
  tokenInFlight.clear();
}

/**
 * Cliente HTTP de solo lectura para POST /asociados/personas/consulta.
 *
 * - Autentica contra la MISMA base configurada en SIE_PERSON_LOOKUP_BASE_URL.
 * - Cachea el token por baseUrl+usuario (no reutiliza tokens del 8080 ni de
 *   otro ambiente).
 * - Reintenta solo 5xx/timeout/conexión (máximo 2), nunca resultados de
 *   negocio, validación ni autorización.
 * - Ante 401 renueva el token una sola vez; ante 429 respeta Retry-After solo
 *   si es corto, para no bloquear una consulta interactiva.
 */
export class SiePersonClient {
  public constructor(
    private readonly config: SiePersonLookupConfig,
    private readonly fetcher: FetchLike = fetch,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((resolve) => setTimeout(resolve, ms)),
  ) {}

  public async lookup(
    input: SiePersonLookupRequest,
    options: LookupOptions = {},
  ): Promise<SiePersonLookupResponse> {
    const request = siePersonLookupRequestSchema.safeParse(input);
    if (!request.success) {
      throw new SiePersonLookupError("La identidad documental no es válida.", {
        code: "INVALID_REQUEST",
        retryable: false,
        correlationId: options.correlationId,
      });
    }

    const deadline = this.now() + this.config.totalTimeoutMs;
    let attempts = 0;
    let retries = 0;
    let reauthenticated = false;
    let rateLimitRetried = false;
    const cacheKey = this.cacheKey();

    while (true) {
      attempts += 1;
      try {
        const token = await this.token(deadline, options.correlationId);
        const response = await this.request(
          "/asociados/personas/consulta",
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(request.data),
          },
          deadline,
          options.correlationId,
        );

        if (response.status === 401 && !reauthenticated) {
          reauthenticated = true;
          this.invalidateToken(cacheKey);
          continue;
        }

        if (response.status === 429 && !rateLimitRetried) {
          const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
          if (retryAfterMs !== undefined && retryAfterMs > 0 && retryAfterMs <= MAX_RATE_LIMIT_WAIT_MS) {
            rateLimitRetried = true;
            await this.sleep(retryAfterMs);
            continue;
          }
        }

        if (!response.ok) {
          throw this.toError(response, options.correlationId);
        }

        const body = await this.json(response, options.correlationId);
        const parsed = siePersonLookupResponseSchema.safeParse(body);
        if (!parsed.success) {
          throw new SiePersonLookupError("SIE devolvió una respuesta institucional no válida.", {
            code: "SIE_INVALID_RESPONSE",
            retryable: false,
            correlationId: options.correlationId,
          });
        }
        assertIdentityMatches(parsed.data, request.data, options.correlationId);
        return parsed.data;
      } catch (error) {
        const lookupError = normalizeError(error, options.correlationId);
        if (!lookupError.retryable || retries >= MAX_RETRIES) {
          throw withAttempts(lookupError, attempts, retries);
        }
        const delay = RETRY_DELAYS_MS[Math.min(retries, RETRY_DELAYS_MS.length - 1)] ?? 1_500;
        if (this.now() + delay >= deadline) {
          throw withAttempts(lookupError, attempts, retries);
        }
        await this.sleep(delay);
        retries += 1;
      }
    }
  }

  private async token(deadline: number, correlationId?: string): Promise<string> {
    const key = this.cacheKey();
    const cached = tokenCache.get(key);
    if (cached && cached.expiresAt - TOKEN_SAFETY_WINDOW_MS > this.now()) {
      return cached.token;
    }

    const inFlight = tokenInFlight.get(key);
    if (inFlight) return inFlight;

    const promise = this.login(deadline, correlationId)
      .then((token) => {
        tokenCache.set(key, token);
        return token.token;
      })
      .finally(() => {
        tokenInFlight.delete(key);
      });
    tokenInFlight.set(key, promise);
    return promise;
  }

  private async login(deadline: number, correlationId?: string): Promise<TokenCacheEntry> {
    const response = await this.request(
      "/auth/login",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ usuario: this.config.user, clave: this.config.password }),
      },
      deadline,
      correlationId,
    );
    if (!response.ok) throw this.toError(response, correlationId);
    const body = await this.json(response, correlationId);
    const token = isRecord(body) ? body.token : undefined;
    const expiresInSeconds = isRecord(body) ? body.expiraEnSegundos : undefined;
    if (
      typeof token !== "string" ||
      !token ||
      typeof expiresInSeconds !== "number" ||
      !Number.isInteger(expiresInSeconds) ||
      expiresInSeconds <= 30
    ) {
      throw new SiePersonLookupError("SIE devolvió una autenticación no válida.", {
        code: "SIE_INVALID_RESPONSE",
        retryable: false,
        correlationId,
      });
    }
    return { token, expiresAt: this.now() + expiresInSeconds * 1000 };
  }

  /**
   * fetch nativo no permite separar connect y read: se aplica un abort por
   * readTimeout y un presupuesto total (totalTimeout). connectTimeout se valida
   * en la configuración y queda disponible para un agente HTTP dedicado.
   */
  private async request(
    path: string,
    init: RequestInit,
    deadline: number,
    correlationId?: string,
  ): Promise<Response> {
    const remaining = deadline - this.now();
    const timeoutMs = Math.min(this.config.readTimeoutMs, remaining);
    if (timeoutMs <= 0) {
      throw new SiePersonLookupError("SIE no respondió dentro del tiempo permitido.", {
        code: "SIE_TIMEOUT",
        retryable: true,
        correlationId,
      });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await this.fetcher(`${this.config.baseUrl}${path}`, {
        ...init,
        signal: controller.signal,
        cache: "no-store",
      });
    } catch (cause) {
      const aborted = cause instanceof Error && cause.name === "AbortError";
      throw new SiePersonLookupError(
        aborted
          ? "SIE no respondió dentro del tiempo permitido."
          : "No fue posible conectar con SIE.",
        {
          code: aborted ? "SIE_TIMEOUT" : "SIE_CONNECTION",
          retryable: true,
          correlationId,
          cause,
        },
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private async json(response: Response, correlationId?: string): Promise<unknown> {
    try {
      return await response.json();
    } catch {
      throw new SiePersonLookupError("SIE devolvió una respuesta no válida.", {
        code: "SIE_INVALID_RESPONSE",
        retryable: false,
        correlationId,
      });
    }
  }

  private toError(response: Response, correlationId?: string): SiePersonLookupError {
    const status = response.status;
    const code =
      status === 400
        ? "SIE_BAD_REQUEST"
        : status === 401
          ? "SIE_AUTHENTICATION"
          : status === 403
            ? "SIE_FORBIDDEN"
            : status === 404
              ? "SIE_ENDPOINT_NOT_FOUND"
              : status === 429
                ? "SIE_RATE_LIMITED"
                : status >= 500
                  ? "SIE_SERVER_ERROR"
                  : "SIE_UNAVAILABLE";
    const message =
      code === "SIE_ENDPOINT_NOT_FOUND"
        ? "El endpoint de consulta institucional no está disponible en la URL configurada."
        : code === "SIE_AUTHENTICATION"
          ? "SIE rechazó la autenticación técnica."
          : code === "SIE_FORBIDDEN"
            ? "SIE rechazó la consulta por permisos."
            : code === "SIE_RATE_LIMITED"
              ? "SIE limitó temporalmente las consultas."
              : code === "SIE_BAD_REQUEST"
                ? "SIE rechazó la solicitud de consulta."
                : "SIE no está disponible en este momento.";
    return new SiePersonLookupError(message, {
      code,
      httpStatus: status,
      retryable: status >= 500,
      retryAfterMs: parseRetryAfterMs(response.headers.get("retry-after")),
      correlationId,
    });
  }

  private cacheKey(): string {
    return `${this.config.baseUrl}|${this.config.user}`;
  }

  private invalidateToken(key: string): void {
    tokenCache.delete(key);
    tokenInFlight.delete(key);
  }
}

function normalizeError(error: unknown, correlationId?: string): SiePersonLookupError {
  if (error instanceof SiePersonLookupError) return error;
  return new SiePersonLookupError("No fue posible consultar SIE en este momento.", {
    code: "SIE_UNAVAILABLE",
    retryable: false,
    correlationId,
    cause: error,
  });
}

function withAttempts(error: SiePersonLookupError, attempts: number, retries: number): SiePersonLookupError {
  return new SiePersonLookupError(error.message, {
    code: error.code,
    httpStatus: error.httpStatus,
    retryable: error.retryable,
    retryAfterMs: error.retryAfterMs,
    correlationId: error.correlationId,
    attempts,
    retries,
    cause: error,
  });
}

function assertIdentityMatches(
  response: SiePersonLookupResponse,
  request: SiePersonLookupRequest,
  correlationId?: string,
): void {
  if (response.resultado !== "FOUND" || !response.persona) return;
  if (
    response.persona.tipoDocumento !== request.tipoDocumento ||
    response.persona.numeroDocumento !== request.numeroDocumento
  ) {
    throw new SiePersonLookupError("SIE devolvió una identidad distinta a la solicitada.", {
      code: "SIE_INVALID_RESPONSE",
      retryable: false,
      correlationId,
    });
  }
}

function parseRetryAfterMs(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const date = Date.parse(value);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, date - Date.now());
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
