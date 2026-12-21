import { prisma } from '@/lib/prisma';
import { CredentialType } from '@prisma/client';

export class LoginRepository {
  private mustChangePasswordColumnAvailable: boolean | null = null;

  private async hasMustChangePasswordColumn(): Promise<boolean> {
    if (this.mustChangePasswordColumnAvailable !== null) {
      return this.mustChangePasswordColumnAvailable;
    }

    const rows = await prisma.$queryRawUnsafe<Array<{ exists: boolean }>>(
      `SELECT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'auth_users'
          AND column_name = 'must_change_password'
      ) AS "exists"`,
    );
    this.mustChangePasswordColumnAvailable = rows[0]?.exists === true;
    return this.mustChangePasswordColumnAvailable;
  }

  /**
   * Obtiene todas las cuentas activas que comparten un correo (comparación
   * case-insensitive) junto con su credencial PASSWORD activa.
   */
  async findUsersWithPassword(email: string) {
    const select = {
      id: true,
      status: true,
      lockedUntil: true,
      roleId: true,
      role: { select: { id: true, slug: true, isActive: true } },
      userRoles: { select: { role: { select: { id: true, slug: true, isActive: true } } } },
      credentials: {
        where: {
          type: CredentialType.PASSWORD,
          isActive: true,
        },
        take: 1,
        select: { secret: true },
      },
    };

    const where = { email: { equals: email, mode: "insensitive" as const } };
    return await this.hasMustChangePasswordColumn()
      ? prisma.user.findMany({ where, take: 10, select: { ...select, mustChangePassword: true } })
      : prisma.user.findMany({ where, take: 10, select });
  }

  /**
   * Compatibilidad con consumidores que esperan una sola cuenta por correo.
   */
  async findUserWithPassword(email: string) {
    const users = await this.findUsersWithPassword(email);
    return users[0] ?? null;
  }
}

export const loginRepository = new LoginRepository();
