import { describe, expect, it } from "vitest";

import { readOnlyPoolConfig } from "./source";

describe("readOnlyPoolConfig (READ ONLY determinista)", () => {
  it("fija default_transaction_read_only=on vía options", () => {
    const config = readOnlyPoolConfig("postgresql://u:p@localhost:5432/bdafiliacion", false);
    expect(config.options).toBe("-c default_transaction_read_only=on");
  });

  it("conserva statement_timeout", () => {
    const config = readOnlyPoolConfig("postgresql://u:p@localhost:5432/bdafiliacion", false);
    expect(config.statement_timeout).toBe(120000);
  });

  it("no depende de un handler 'connect' (sin consulta SET concurrente)", () => {
    const config = readOnlyPoolConfig("postgresql://u:p@localhost:5432/bdafiliacion", false);
    expect(config).not.toHaveProperty("on");
  });
});
