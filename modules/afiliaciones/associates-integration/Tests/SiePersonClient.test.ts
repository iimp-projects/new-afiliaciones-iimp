import { beforeEach, describe, expect, it, vi } from "vitest";
import { SiePersonClient, resetSiePersonTokenCacheForTests } from "../Clients/SiePersonClient";
import { SiePersonLookupError } from "../Models/SiePersonLookup";
import { foundResponse, testConfig } from "./siePersonFixtures";

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

const login = () => jsonResponse({ token: "tok-1", expiraEnSegundos: 1800 });
const requestBody = { tipoDocumento: "DNI" as const, numeroDocumento: "41000057" };

function clientWith(mock: ReturnType<typeof vi.fn>, config = testConfig(), now = Date.now, sleep?: (ms: number) => Promise<void>) {
  return new SiePersonClient(
    config,
    mock as unknown as typeof fetch,
    now,
    sleep ?? (async () => undefined),
  );
}

describe("SiePersonClient", () => {
  beforeEach(() => {
    resetSiePersonTokenCacheForTests();
  });

  it("autentica contra la URL configurada y consulta el endpoint A02.1", async () => {
    const mock = vi.fn()
      .mockResolvedValueOnce(login())
      .mockResolvedValueOnce(jsonResponse(foundResponse()));

    const result = await clientWith(mock).lookup(requestBody);

    expect(result.resultado).toBe("FOUND");
    expect(mock.mock.calls[0]?.[0]).toBe("http://localhost:8081/servicio-eventos/api/auth/login");
    expect(mock.mock.calls[1]?.[0]).toBe("http://localhost:8081/servicio-eventos/api/asociados/personas/consulta");
    const init = mock.mock.calls[1]?.[1] as RequestInit;
    expect(init.headers).toMatchObject({ authorization: "Bearer tok-1" });
    expect(JSON.parse(String(init.body))).toEqual(requestBody);
  });

  it("cachea el token y evita logins duplicados en consultas secuenciales", async () => {
    const mock = vi.fn()
      .mockResolvedValueOnce(login())
      .mockResolvedValueOnce(jsonResponse(foundResponse()))
      .mockResolvedValueOnce(jsonResponse(foundResponse()));

    const client = clientWith(mock);
    await client.lookup(requestBody);
    await client.lookup(requestBody);

    const loginCalls = mock.mock.calls.filter((call) => String(call[0]).endsWith("/auth/login"));
    expect(loginCalls).toHaveLength(1);
    expect(mock).toHaveBeenCalledTimes(3);
  });

  it("deduplica un login concurrente", async () => {
    let releaseLogin: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => { releaseLogin = resolve; });
    const mock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/auth/login")) {
        await gate;
        return login();
      }
      return jsonResponse(foundResponse());
    });
    const client = clientWith(mock);

    const first = client.lookup(requestBody);
    const second = client.lookup(requestBody);
    releaseLogin?.();
    await Promise.all([first, second]);

    const loginCalls = mock.mock.calls.filter((call) => String(call[0]).endsWith("/auth/login"));
    expect(loginCalls).toHaveLength(1);
  });

  it("renueva el token una sola vez ante 401", async () => {
    const mock = vi.fn()
      .mockResolvedValueOnce(login())
      .mockResolvedValueOnce(jsonResponse({}, 401))
      .mockResolvedValueOnce(login())
      .mockResolvedValueOnce(jsonResponse(foundResponse()));

    const result = await clientWith(mock).lookup(requestBody);

    expect(result.resultado).toBe("FOUND");
    const loginCalls = mock.mock.calls.filter((call) => String(call[0]).endsWith("/auth/login"));
    expect(loginCalls).toHaveLength(2);
  });

  it("no entra en bucle si el segundo intento también responde 401", async () => {
    const mock = vi.fn()
      .mockResolvedValueOnce(login())
      .mockResolvedValueOnce(jsonResponse({}, 401))
      .mockResolvedValueOnce(login())
      .mockResolvedValueOnce(jsonResponse({}, 401));

    await expect(clientWith(mock).lookup(requestBody)).rejects.toMatchObject({
      code: "SIE_AUTHENTICATION",
      retryable: false,
    });
    expect(mock).toHaveBeenCalledTimes(4);
  });

  it("reintenta 5xx como máximo dos veces", async () => {
    const mock = vi.fn()
      .mockResolvedValueOnce(login())
      .mockResolvedValueOnce(jsonResponse({}, 500))
      .mockResolvedValueOnce(jsonResponse({}, 500))
      .mockResolvedValueOnce(jsonResponse({}, 500));

    await expect(clientWith(mock).lookup(requestBody)).rejects.toMatchObject({
      code: "SIE_SERVER_ERROR",
      attempts: 3,
      retries: 2,
    });
    const lookupCalls = mock.mock.calls.filter((call) => String(call[0]).endsWith("/consulta"));
    expect(lookupCalls).toHaveLength(3);
  });

  it("se recupera de un 5xx transitorio", async () => {
    const mock = vi.fn()
      .mockResolvedValueOnce(login())
      .mockResolvedValueOnce(jsonResponse({}, 503))
      .mockResolvedValueOnce(jsonResponse(foundResponse()));

    const result = await clientWith(mock).lookup(requestBody);

    expect(result.resultado).toBe("FOUND");
    expect(mock).toHaveBeenCalledTimes(3);
  });

  it.each([
    [400, "SIE_BAD_REQUEST"],
    [403, "SIE_FORBIDDEN"],
    [404, "SIE_ENDPOINT_NOT_FOUND"],
    [500, "SIE_SERVER_ERROR"],
  ])("mapea HTTP %s a %s", async (status, code) => {
    const mock = vi.fn()
      .mockResolvedValueOnce(login())
      .mockResolvedValueOnce(jsonResponse({}, status))
      .mockResolvedValueOnce(jsonResponse({}, status))
      .mockResolvedValueOnce(jsonResponse({}, status));

    await expect(clientWith(mock).lookup(requestBody)).rejects.toMatchObject({ code });
    if (status < 500) expect(mock).toHaveBeenCalledTimes(2);
    else expect(mock).toHaveBeenCalledTimes(4);
  });

  it("no reintenta 429 sin Retry-After corto", async () => {
    const mock = vi.fn()
      .mockResolvedValueOnce(login())
      .mockResolvedValueOnce(jsonResponse({}, 429));

    await expect(clientWith(mock).lookup(requestBody)).rejects.toMatchObject({
      code: "SIE_RATE_LIMITED",
      retryable: false,
    });
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it("respeta un Retry-After corto y no espera un minuto", async () => {
    const sleep = vi.fn(async () => undefined);
    const mock = vi.fn()
      .mockResolvedValueOnce(login())
      .mockResolvedValueOnce(jsonResponse({}, 429, { "retry-after": "1" }))
      .mockResolvedValueOnce(jsonResponse({}, 429, { "retry-after": "1" }));

    await expect(clientWith(mock, testConfig(), Date.now, sleep).lookup(requestBody)).rejects.toMatchObject({
      code: "SIE_RATE_LIMITED",
    });
    expect(sleep).toHaveBeenCalledWith(1000);
    const lookupCalls = mock.mock.calls.filter((call) => String(call[0]).endsWith("/consulta"));
    expect(lookupCalls).toHaveLength(2);
  });

  it("no reintenta un Retry-After largo", async () => {
    const mock = vi.fn()
      .mockResolvedValueOnce(login())
      .mockResolvedValueOnce(jsonResponse({}, 429, { "retry-after": "60" }));

    await expect(clientWith(mock).lookup(requestBody)).rejects.toMatchObject({
      code: "SIE_RATE_LIMITED",
      retryAfterMs: 60000,
    });
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it("reintenta timeout/conexión y luego falla de forma tipada", async () => {
    const mock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/auth/login")) return login();
      const error = new Error("aborted");
      error.name = "AbortError";
      throw error;
    });

    await expect(clientWith(mock).lookup(requestBody)).rejects.toMatchObject({
      code: "SIE_TIMEOUT",
      attempts: 3,
      retries: 2,
    });
  });

  it("distingue error de conexión", async () => {
    const mock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/auth/login")) return login();
      throw new TypeError("fetch failed");
    });

    await expect(clientWith(mock).lookup(requestBody)).rejects.toMatchObject({
      code: "SIE_CONNECTION",
      attempts: 3,
    });
  });

  it("rechaza JSON o contrato SIE inválido sin reintentar", async () => {
    const invalidJson = vi.fn()
      .mockResolvedValueOnce(login())
      .mockResolvedValueOnce(new Response("no-json", { status: 200 }));
    await expect(clientWith(invalidJson).lookup(requestBody)).rejects.toMatchObject({
      code: "SIE_INVALID_RESPONSE",
    });

    resetSiePersonTokenCacheForTests();
    const invalidShape = vi.fn()
      .mockResolvedValueOnce(login())
      .mockResolvedValueOnce(jsonResponse({ estado: true, resultado: "FOUND" }));
    await expect(clientWith(invalidShape).lookup(requestBody)).rejects.toMatchObject({
      code: "SIE_INVALID_RESPONSE",
    });
  });

  it("rechaza una identidad distinta a la solicitada", async () => {
    const mock = vi.fn()
      .mockResolvedValueOnce(login())
      .mockResolvedValueOnce(jsonResponse(foundResponse("ASOCIADO_EXISTENTE", { persona: { numeroDocumento: "99999999" } })));

    await expect(clientWith(mock).lookup(requestBody)).rejects.toMatchObject({
      code: "SIE_INVALID_RESPONSE",
    });
  });

  it("valida la identidad antes de llamar a la red", async () => {
    const mock = vi.fn();
    await expect(
      clientWith(mock).lookup({ tipoDocumento: "DNI", numeroDocumento: "123" }),
    ).rejects.toBeInstanceOf(SiePersonLookupError);
    expect(mock).not.toHaveBeenCalled();
  });

  it("respeta el presupuesto total de tiempo", async () => {
    let clock = 0;
    const sleep = vi.fn(async (ms: number) => { clock += ms; });
    const mock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/auth/login")) return login();
      return jsonResponse({}, 500);
    });

    await expect(
      clientWith(mock, testConfig({ totalTimeoutMs: 1_200 }), () => clock, sleep).lookup(requestBody),
    ).rejects.toMatchObject({ code: "SIE_SERVER_ERROR" });

    const lookupCalls = mock.mock.calls.filter((call) => String(call[0]).endsWith("/consulta"));
    expect(lookupCalls).toHaveLength(2);
    expect(sleep).toHaveBeenCalledWith(500);
  });

  it("no incluye el documento en los errores", async () => {
    const mock = vi.fn()
      .mockResolvedValueOnce(login())
      .mockResolvedValueOnce(jsonResponse({}, 400));

    try {
      await clientWith(mock).lookup(requestBody);
      throw new Error("debía fallar");
    } catch (error) {
      expect(error).toBeInstanceOf(SiePersonLookupError);
      expect(JSON.stringify(error)).not.toContain("41000057");
      expect((error as Error).message).not.toContain("41000057");
    }
  });
});
