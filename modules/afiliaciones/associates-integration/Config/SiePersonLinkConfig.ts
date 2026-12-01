import { isSiePersonLookupAvailable } from "./SiePersonLookupConfig";

export function isSiePersonLinkEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const normalized = env.SIE_PERSON_LINK_ENABLED?.trim().toLowerCase();
  return normalized === "true" || normalized === "1";
}

export function isSiePersonLinkAvailable(env: Record<string, string | undefined> = process.env): boolean {
  return isSiePersonLinkEnabled(env) && isSiePersonLookupAvailable(env);
}
