export const INSTITUTIONAL_CODE_GENERATION_PERMISSION = "update:associates";

export class InstitutionalCodeAuthorizationError extends Error {
  public readonly code = "UNAUTHORIZED";

  public constructor(message = "No tienes permiso para generar códigos institucionales.") {
    super(message);
    this.name = "InstitutionalCodeAuthorizationError";
  }
}

export type InstitutionalCodeActor =
  | {
      system?: false;
      userId: number;
      permissions: Set<string>;
      source?: string;
      authorizedByUserId?: number | null;
    }
  | {
      system: true;
      source: string;
      authorizedByUserId?: number | null;
    };

export function isSystemInstitutionalCodeActor(
  actor: InstitutionalCodeActor,
): actor is Extract<InstitutionalCodeActor, { system: true }> {
  return actor.system === true;
}

export function assertCanGenerateInstitutionalCode(
  actor: InstitutionalCodeActor | null | undefined,
): void {
  if (!actor) throw new InstitutionalCodeAuthorizationError();
  if (actor.system === true) {
    if (!actor.source.trim()) throw new InstitutionalCodeAuthorizationError("El actor técnico requiere un origen auditable.");
    return;
  }
  if (actor.permissions.has("manage:all")) return;
  if (actor.permissions.has(INSTITUTIONAL_CODE_GENERATION_PERMISSION)) return;
  throw new InstitutionalCodeAuthorizationError();
}
