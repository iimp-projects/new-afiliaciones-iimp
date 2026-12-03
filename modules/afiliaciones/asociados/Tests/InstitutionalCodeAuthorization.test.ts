import { describe, expect, it } from "vitest";
import {
  INSTITUTIONAL_CODE_GENERATION_PERMISSION,
  InstitutionalCodeAuthorizationError,
  assertCanGenerateInstitutionalCode,
} from "../Services/InstitutionalCodeAuthorization";

describe("assertCanGenerateInstitutionalCode", () => {
  it("rechaza actor ausente", () => {
    expect(() => assertCanGenerateInstitutionalCode(null)).toThrow(InstitutionalCodeAuthorizationError);
  });

  it("rechaza permisos insuficientes", () => {
    expect(() => assertCanGenerateInstitutionalCode({ userId: 1, permissions: new Set(["read:associates"]) })).toThrow(
      InstitutionalCodeAuthorizationError,
    );
  });

  it("acepta update:associates", () => {
    expect(() =>
      assertCanGenerateInstitutionalCode({ userId: 1, permissions: new Set([INSTITUTIONAL_CODE_GENERATION_PERMISSION]) }),
    ).not.toThrow();
  });

  it("acepta manage:all", () => {
    expect(() => assertCanGenerateInstitutionalCode({ userId: 1, permissions: new Set(["manage:all"]) })).not.toThrow();
  });

  it("acepta un actor técnico con origen auditable", () => {
    expect(() =>
      assertCanGenerateInstitutionalCode({ system: true, source: "APPLICATION_STATUS_CALCULATOR" }),
    ).not.toThrow();
  });

  it("rechaza un actor técnico sin origen", () => {
    expect(() => assertCanGenerateInstitutionalCode({ system: true, source: "  " })).toThrow(
      InstitutionalCodeAuthorizationError,
    );
  });
});
