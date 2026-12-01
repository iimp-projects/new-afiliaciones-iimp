import { describe, expect, it } from "vitest";
import {
  isSiePersonLinkAvailable,
  isSiePersonLinkEnabled,
} from "../Config/SiePersonLinkConfig";

const lookupEnv: Record<string, string | undefined> = {
  SIE_PERSON_LOOKUP_ENABLED: "true",
  SIE_PERSON_LOOKUP_BASE_URL: "http://localhost:8081/servicio-eventos/api",
  SIE_PERSON_LOOKUP_USER: "lookup-user",
  SIE_PERSON_LOOKUP_PASSWORD: "lookup-pass",
};

describe("SIE person link feature flags", () => {
  it("se deshabilita por defecto y con valores desconocidos", () => {
    expect(isSiePersonLinkEnabled({})).toBe(false);
    expect(isSiePersonLinkEnabled({ SIE_PERSON_LINK_ENABLED: "false" })).toBe(false);
    expect(isSiePersonLinkEnabled({ SIE_PERSON_LINK_ENABLED: "yes" })).toBe(false);
  });

  it("acepta true/1 y exige configuración de lookup para estar disponible", () => {
    expect(isSiePersonLinkEnabled({ SIE_PERSON_LINK_ENABLED: "true" })).toBe(true);
    expect(isSiePersonLinkEnabled({ SIE_PERSON_LINK_ENABLED: "1" })).toBe(true);

    expect(isSiePersonLinkAvailable({ SIE_PERSON_LINK_ENABLED: "true" })).toBe(false);
    expect(isSiePersonLinkAvailable({ ...lookupEnv, SIE_PERSON_LINK_ENABLED: "true" })).toBe(true);
    expect(isSiePersonLinkAvailable({ ...lookupEnv, SIE_PERSON_LINK_ENABLED: "false" })).toBe(false);
  });
});
