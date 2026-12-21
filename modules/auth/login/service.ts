import bcrypt from 'bcryptjs';
import { loginRepository } from './repository';
import { securityService } from '../security';
import { sessionService } from '../session';
import { verificationTokenRateLimiter } from '../rate-limit/VerificationTokenRateLimiter';
import { AuthenticationError, SecurityError } from '../errors';
import type { LoginInputDTO, LoginRequestMeta } from './types';
import { roleMatchesWorkspace } from '../context/roleScope';

type LoginRole = { id: number; slug: string; isActive: boolean };

function resolveActiveRoleId(
  user: {
    roleId?: number | null;
    role?: LoginRole | null;
    userRoles?: Array<{ role?: LoginRole | null }>;
  },
  workspace?: LoginInputDTO["workspace"],
): number | null {
  const availableRoles: LoginRole[] = [];
  const seen = new Set<number>();
  const addRole = (role: LoginRole | null | undefined) => {
    if (!role || !role.isActive || seen.has(role.id)) return;
    seen.add(role.id);
    availableRoles.push(role);
  };

  addRole(user.role);
  for (const item of user.userRoles ?? []) addRole(item.role);

  if (!workspace) return user.role?.isActive ? user.role.id : user.roleId ?? null;

  const matches = availableRoles.filter((role) => roleMatchesWorkspace(role.slug, workspace));
  if (matches.length === 0) {
    throw new AuthenticationError("Tu cuenta no tiene acceso al tipo de acceso seleccionado.");
  }
  const primary = matches.find((role) => role.id === user.role?.id);
  return (primary ?? matches[0]).id;
}

const LOGIN_IP_LIMIT = 20;
const LOGIN_IP_WINDOW_MINUTES = 15;

function normalizeIpAddress(ipAddress?: string | null): string {
  return ipAddress?.split(',')[0]?.trim() || 'unknown';
}

export class LoginService {
  async authenticate(
    credentials: LoginInputDTO,
    meta: LoginRequestMeta
  ): Promise<{ sessionId: string; mustChangePassword: boolean }> {
    // Rate limiting por IP: coexiste con el lockout por cuenta.
    const ipAddress = normalizeIpAddress(meta.ipAddress);
    const ipAllowed = await verificationTokenRateLimiter.consume(
      'login:ip',
      ipAddress,
      LOGIN_IP_LIMIT,
      LOGIN_IP_WINDOW_MINUTES,
    );
    if (!ipAllowed) {
      throw new SecurityError('Demasiados intentos de acceso. Intente nuevamente más tarde.');
    }

    // El email es el identificador de autenticación y debe tratarse de forma
    // consistente con el alta (trim + lowercase), sin depender del frontend.
    const normalizedEmail = credentials.email.trim().toLowerCase();
    const repo = loginRepository as typeof loginRepository & {
      findUsersWithPassword?: (email: string) => Promise<Array<Record<string, unknown>>>;
    };
    const candidates: Array<Record<string, unknown>> =
      typeof repo.findUsersWithPassword === 'function'
        ? await repo.findUsersWithPassword(normalizedEmail)
        : [await loginRepository.findUserWithPassword(normalizedEmail)].filter(Boolean) as Array<Record<string, unknown>>;

    if (candidates.length === 0) {
      throw new AuthenticationError('Credenciales inválidas.');
    }

    let user: Record<string, unknown> | null = null;
    if (candidates.length === 1) {
      user = candidates[0];
      if (securityService.isAccountLocked(user.lockedUntil as Date | null)) {
        throw new SecurityError('La cuenta se encuentra bloqueada por exceso de intentos fallidos. Intente más tarde.');
      }
      if (user.status !== 'ACTIVE') {
        throw new AuthenticationError('La cuenta no se encuentra activa.');
      }
      const activeCredential = (user.credentials as Array<{ secret: string }> | undefined)?.[0];
      if (!activeCredential) {
        throw new AuthenticationError('Credenciales inválidas.');
      }
      const isPasswordValid = await bcrypt.compare(credentials.password, activeCredential.secret);
      if (!isPasswordValid) {
        await securityService.handleLoginFailure(user.id as number, meta);
        throw new AuthenticationError('Credenciales inválidas.');
      }
    } else {
      // Varias cuentas comparten el mismo correo (p. ej. asociado y comité con
      // contraseñas distintas). Se autentica la cuenta cuya contraseña coincide.
      const activeCandidates = candidates.filter(
        (candidate) =>
          candidate.status === 'ACTIVE' &&
          !securityService.isAccountLocked(candidate.lockedUntil as Date | null) &&
          Array.isArray(candidate.credentials) &&
          (candidate.credentials as Array<{ secret: string }>).length > 0,
      );
      const matched: Array<Record<string, unknown>> = [];
      for (const candidate of activeCandidates) {
        const credential = (candidate.credentials as Array<{ secret: string }>)[0];
        if (await bcrypt.compare(credentials.password, credential.secret)) {
          matched.push(candidate);
        }
      }
      if (matched.length > 1) {
        throw new AuthenticationError('Existen varias cuentas activas asociadas a este correo. Contacta al administrador.');
      }
      if (matched.length === 1) {
        user = matched[0];
      } else if (activeCandidates.length === 0) {
        const first = candidates[0];
        if (securityService.isAccountLocked(first.lockedUntil as Date | null)) {
          throw new SecurityError('La cuenta se encuentra bloqueada por exceso de intentos fallidos. Intente más tarde.');
        }
        throw new AuthenticationError('La cuenta no se encuentra activa.');
      } else {
        await securityService.handleLoginFailure(activeCandidates[0].id as number, meta);
        throw new AuthenticationError('Credenciales inválidas.');
      }
    }

    if (!user) throw new AuthenticationError('Credenciales inválidas.');

    // Se delega el meta directo
    await securityService.handleLoginSuccess(user.id as number, meta);

    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + 24);

    const activeRoleId = resolveActiveRoleId(
      user as { roleId?: number | null; role?: LoginRole | null; userRoles?: Array<{ role?: LoginRole | null }> },
      credentials.workspace,
    );

    const session = await sessionService.createSession({
      userId: user.id as number,
      activeRoleId,
      expiresAt,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      os: meta.os,
      browser: meta.browser,
    });

    // Cambio obligatorio de contraseña: el login tiene éxito, pero el frontend
    // debe redirigir al flujo de cambio antes de otorgar acceso pleno.
    return {
      sessionId: session.id,
      mustChangePassword: user.mustChangePassword === true,
    };
  }
}

export const loginService = new LoginService();
