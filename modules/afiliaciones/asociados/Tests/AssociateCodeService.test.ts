import { afterEach, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { AssociateCodeService, isInternalAssociateCodeGenerationEnabled } from "../Services/AssociateCodeService";

function txWith(overrides: Record<string, unknown> = {}) {
  return {
    person: {
      findUnique: vi.fn().mockResolvedValue({ associateCode: null }),
      update: vi.fn(),
    },
    associateCodeSequence: {
      upsert: vi.fn().mockResolvedValue({ lastValue: 1 }),
    },
    $executeRaw: vi.fn(),
    ...overrides,
  } as unknown as Prisma.TransactionClient;
}

afterEach(() => {
  delete process.env.ASSOCIATE_INTERNAL_CODE_GENERATION_ENABLED;
});

describe("AssociateCodeService", () => {
  it("por defecto no genera cÃ³digos ni incrementa la secuencia", async () => {
    const tx = txWith();
    const result = await new AssociateCodeService().assignForPerson(7, tx);
    expect(result).toBeNull();
    expect(tx.associateCodeSequence.upsert).not.toHaveBeenCalled();
    expect(tx.person.update).not.toHaveBeenCalled();
  });

  it("conserva un cÃ³digo interno existente sin incrementar", async () => {
    process.env.ASSOCIATE_INTERNAL_CODE_GENERATION_ENABLED = "false";
    const tx = txWith({ person: { findUnique: vi.fn().mockResolvedValue({ associateCode: "A-00041" }), update: vi.fn() } });
    await expect(new AssociateCodeService().assignForPerson(7, tx)).resolves.toBe("A-00041");
    expect(tx.associateCodeSequence.upsert).not.toHaveBeenCalled();
  });

  it("genera A-00001 solo si el flag estÃ¡ habilitado", async () => {
    process.env.ASSOCIATE_INTERNAL_CODE_GENERATION_ENABLED = "true";
    const tx = txWith();
    await expect(new AssociateCodeService().assignForPerson(7, tx)).resolves.toBe("A-00001");
    expect(tx.associateCodeSequence.upsert).toHaveBeenCalledTimes(1);
    expect(tx.person.update).toHaveBeenCalledWith({ where: { id: 7 }, data: { associateCode: "A-00001" } });
  });

  it("reconoce el flag true/1", () => {
    expect(isInternalAssociateCodeGenerationEnabled({ ASSOCIATE_INTERNAL_CODE_GENERATION_ENABLED: "true" } as unknown as NodeJS.ProcessEnv)).toBe(true);
    expect(isInternalAssociateCodeGenerationEnabled({ ASSOCIATE_INTERNAL_CODE_GENERATION_ENABLED: "1" } as unknown as NodeJS.ProcessEnv)).toBe(true);
    expect(isInternalAssociateCodeGenerationEnabled({} as unknown as NodeJS.ProcessEnv)).toBe(false);
  });
});

