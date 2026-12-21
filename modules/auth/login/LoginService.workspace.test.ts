import { beforeEach, describe, expect, it, vi } from "vitest";
import bcrypt from "bcryptjs";

const findUserWithPassword = vi.hoisted(() => vi.fn());
const findUsersWithPassword = vi.hoisted(() => vi.fn());
const consume = vi.hoisted(() => vi.fn());
const createSession = vi.hoisted(() => vi.fn());

vi.mock("./repository", () => ({ loginRepository: { findUserWithPassword, findUsersWithPassword } }));
vi.mock("../security", () => ({
  securityService: {
    isAccountLocked: vi.fn(() => false),
    handleLoginFailure: vi.fn(),
    handleLoginSuccess: vi.fn(),
  },
}));
vi.mock("../session", () => ({ sessionService: { createSession } }));
vi.mock("../errors", () => ({
  AuthenticationError: class AuthenticationError extends Error {},
  SecurityError: class SecurityError extends Error {},
}));
vi.mock("../rate-limit/VerificationTokenRateLimiter", () => ({
  verificationTokenRateLimiter: { consume },
}));

import { LoginService } from "./service";

const PASSWORD = "CorrectPass!";
const validHash = bcrypt.hashSync(PASSWORD, 12);

const associateRole = { id: 2, slug: "ASOCIADO_ACTIVO", isActive: true };
const committeeRole = { id: 5, slug: "COMITE_EVALUADOR", isActive: true };

const dualUser = {
  id: 1,
  status: "ACTIVE",
  lockedUntil: null,
  roleId: committeeRole.id,
  role: committeeRole,
  userRoles: [{ role: associateRole }, { role: committeeRole }],
  credentials: [{ secret: validHash }],
};

describe("LoginService workspace selection", () => {
  beforeEach(() => {
    findUserWithPassword.mockReset();
    findUsersWithPassword.mockReset();
    consume.mockReset();
    createSession.mockReset();
    consume.mockResolvedValue(true);
    createSession.mockResolvedValue({ id: "session-1" });
    findUsersWithPassword.mockImplementation(async (email: string) => {
      const single = await findUserWithPassword(email);
      return single ? [single] : [];
    });
  });

  it("stores the associate role as active when logging into the associate workspace", async () => {
    findUserWithPassword.mockResolvedValueOnce(dualUser);

    await new LoginService().authenticate(
      { email: "dual@iimp.org.pe", password: PASSWORD, workspace: "associate" },
      {},
    );

    expect(createSession).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 1, activeRoleId: associateRole.id }),
    );
  });

  it("stores the committee role as active when logging into the institutional workspace", async () => {
    findUserWithPassword.mockResolvedValueOnce(dualUser);

    await new LoginService().authenticate(
      { email: "dual@iimp.org.pe", password: PASSWORD, workspace: "institutional" },
      {},
    );

    expect(createSession).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 1, activeRoleId: committeeRole.id }),
    );
  });

  it("selects the account whose password matches when two accounts share the same email", async () => {
    const associateOnly = {
      id: 2,
      status: "ACTIVE",
      lockedUntil: null,
      roleId: associateRole.id,
      role: associateRole,
      userRoles: [{ role: associateRole }],
      credentials: [{ secret: bcrypt.hashSync("AssocPass!", 12) }],
    };
    const committeeOnly = {
      id: 3,
      status: "ACTIVE",
      lockedUntil: null,
      roleId: committeeRole.id,
      role: committeeRole,
      userRoles: [{ role: committeeRole }],
      credentials: [{ secret: bcrypt.hashSync("ComitePass!", 12) }],
    };
    findUsersWithPassword.mockResolvedValueOnce([associateOnly, committeeOnly]);

    await new LoginService().authenticate(
      { email: "shared@iimp.org.pe", password: "AssocPass!" },
      {},
    );

    expect(createSession).toHaveBeenCalledWith(expect.objectContaining({ userId: 2 }));

    findUsersWithPassword.mockResolvedValueOnce([associateOnly, committeeOnly]);
    createSession.mockClear();

    await new LoginService().authenticate(
      { email: "shared@iimp.org.pe", password: "ComitePass!" },
      {},
    );

    expect(createSession).toHaveBeenCalledWith(expect.objectContaining({ userId: 3 }));
  });

  it("rejects when more than one account with the same email matches the password", async () => {
    const first = {
      id: 2,
      status: "ACTIVE",
      lockedUntil: null,
      roleId: associateRole.id,
      role: associateRole,
      userRoles: [{ role: associateRole }],
      credentials: [{ secret: validHash }],
    };
    const second = {
      ...first,
      id: 3,
      roleId: committeeRole.id,
      role: committeeRole,
      userRoles: [{ role: committeeRole }],
    };
    findUsersWithPassword.mockResolvedValueOnce([first, second]);

    await expect(
      new LoginService().authenticate({ email: "shared@iimp.org.pe", password: PASSWORD }, {}),
    ).rejects.toThrow("varias cuentas activas asociadas");
    expect(createSession).not.toHaveBeenCalled();
  });

  it("rejects an associate-only account trying to enter as institutional", async () => {
    findUserWithPassword.mockResolvedValueOnce({
      ...dualUser,
      roleId: associateRole.id,
      role: associateRole,
      userRoles: [{ role: associateRole }],
    });

    await expect(
      new LoginService().authenticate(
        { email: "associate@iimp.org.pe", password: PASSWORD, workspace: "institutional" },
        {},
      ),
    ).rejects.toThrow("no tiene acceso al tipo de acceso seleccionado");
    expect(createSession).not.toHaveBeenCalled();
  });
});
