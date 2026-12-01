import { describe, expect, it } from "vitest";
import {
  getSiePersonLookupConfig,
  SiePersonLookupConfigurationError,
} from "../Config/SiePersonLookupConfig";

const validEnv: Record<string, string | undefined> = {
  SIE_PERSON_LOOKUP_ENABLED: "true",
  SIE_PERSON_LOOKUP_BASE_URL: "http://localhost:8081/servicio-eventos/api",
  SIE_PERSON_LOOKUP_USER: "lookup-user",
  SIE_PERSON_LOOKUP_PASSWORD: "lookup-pass",
};

function errorCode(env: Record<string, string | undefined>): string | undefined {
  try {
    getSiePersonLookupConfig(env);
    return undefined;
  } catch (error) {
    return error instanceof SiePersonLookupConfigurationError ? error.code : "UNEXPECTED";
  }
}

describe("getSiePersonLookupConfig", () => {
  it("está deshabilitada por defecto", () => {
    expect(errorCode({})).toBe("DISABLED");
    expect(errorCode({ SIE_PERSON_LOOKUP_ENABLED: "false" })).toBe("DISABLED");
  });

  it("rechaza un valor inválido del feature flag", () => {
    expect(errorCode({ SIE_PERSON_LOOKUP_ENABLED: "yes" })).toBe("INVALID");
  });

  it("exige la URL propia y no usa ASSOCIATES_API_BASE_URL como fallback", () => {
    expect(
      errorCode({
        SIE_PERSON_LOOKUP_ENABLED: "true",
        ASSOCIATES_API_BASE_URL: "http://localhost:8080/servicio-eventos/api",
        ASSOCIATES_API_USER: "u",
        ASSOCIATES_API_PASSWORD: "p",
      }),
    ).toBe("INVALID");
  });

  it("valida protocolo, URL y ausencia de credenciales embebidas", () => {
    expect(errorCode({ ...validEnv, SIE_PERSON_LOOKUP_BASE_URL: "no-es-url" })).toBe("INVALID");
    expect(errorCode({ ...validEnv, SIE_PERSON_LOOKUP_BASE_URL: "ftp://localhost/api" })).toBe("INVALID");
    expect(errorCode({ ...validEnv, SIE_PERSON_LOOKUP_BASE_URL: "http://u:p@localhost/api" })).toBe("INVALID");
  });

  it("reutiliza las credenciales técnicas existentes solo si no hay credenciales propias", () => {
    const config = getSiePersonLookupConfig({
      SIE_PERSON_LOOKUP_ENABLED: "true",
      SIE_PERSON_LOOKUP_BASE_URL: "http://localhost:8081/servicio-eventos/api/",
      ASSOCIATES_API_USER: "shared-user",
      ASSOCIATES_API_PASSWORD: "shared-pass",
    });
    expect(config.user).toBe("shared-user");
    expect(config.password).toBe("shared-pass");
    expect(config.baseUrl).toBe("http://localhost:8081/servicio-eventos/api");
    expect(config.connectTimeoutMs).toBe(5_000);
    expect(config.readTimeoutMs).toBe(10_000);
    expect(config.totalTimeoutMs).toBe(15_000);

    const explicit = getSiePersonLookupConfig({
      ...validEnv,
      SIE_PERSON_LOOKUP_USER: "explicit-user",
      SIE_PERSON_LOOKUP_PASSWORD: "explicit-pass",
    });
    expect(explicit.user).toBe("explicit-user");
    expect(explicit.password).toBe("explicit-pass");
  });

  it("falla si no hay credenciales disponibles", () => {
    expect(
      errorCode({
        SIE_PERSON_LOOKUP_ENABLED: "true",
        SIE_PERSON_LOOKUP_BASE_URL: "http://localhost:8081/servicio-eventos/api",
      }),
    ).toBe("INVALID");
  });

  it("valida timeouts y presupuesto total", () => {
    expect(errorCode({ ...validEnv, SIE_PERSON_LOOKUP_READ_TIMEOUT_MS: "99" })).toBe("INVALID");
    expect(
      errorCode({
        ...validEnv,
        SIE_PERSON_LOOKUP_READ_TIMEOUT_MS: "10000",
        SIE_PERSON_LOOKUP_TOTAL_TIMEOUT_MS: "5000",
      }),
    ).toBe("INVALID");
  });

  it("normaliza la URL y no usa el 8080 aunque ASSOCIATES_API_BASE_URL lo indique", () => {
    const config = getSiePersonLookupConfig({
      ...validEnv,
      ASSOCIATES_API_BASE_URL: "http://localhost:8080/servicio-eventos/api",
    });
    expect(config.baseUrl).toBe("http://localhost:8081/servicio-eventos/api");
    expect(config.baseUrl).not.toContain("8080");
  });
});
