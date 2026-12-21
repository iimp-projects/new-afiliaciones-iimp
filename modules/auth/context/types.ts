import type { UserType, UserStatus } from '@prisma/client';
import { ASSOCIATE_ROLE_SLUGS, STAFF_ROLE_SLUGS } from './roleScope';

export interface CurrentUserDTO {
  id: number;
  email: string;
  type: UserType;
  status: UserStatus;
  mustChangePassword: boolean;
  image: string | null;
  /** Código institucional SIE vigente; null si requiere revisión. */
  institutionalCode?: string | null;
  person: {
    firstName: string;
    paternalLastName: string;
    maternalLastName: string | null;
    documentNumber: string;
  };
  role: {
    id: number;
    slug: string;
  };
  availableRoles?: Array<{
    id: number;
    slug: string;
    name: string;
  }>;
  /**
   * Representación interna optimizada (O(1)) para evaluaciones RBAC repetitivas.
   * Almacena los permisos en formato "action:subject".
   */
  permissions: Set<string>;
}

/**
 * Identidad de asociado del contexto activo.
 *
 * Un mismo usuario puede tener varios roles (asociado + comité). Cuando el rol
 * activo es interno, la cuenta deja de comportarse como afiliada aunque su
 * `type` histórico sea AFFILIATE.
 */
export function isAffiliateUser(user: Pick<CurrentUserDTO, "type" | "role">): boolean {
  if (STAFF_ROLE_SLUGS.has(user.role.slug)) return false;
  return user.type === "AFFILIATE" || ASSOCIATE_ROLE_SLUGS.has(user.role.slug);
}
