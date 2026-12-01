import { describe, expect, it } from "vitest";

import {
  MigrationConfigError,
  assertDistinctDatabases,
  assertSafeTarget,
  isLocalHost,
  parseDbUrl,
  resolveMigrationConfig,
} from "./config";

describe("parseDbUrl", () => {
  it("extrae host/port/database sin exponer credenciales", () => {
    expect(parseDbUrl("postgresql://user:pass@localhost:5432/mydb")).toEqual({
      host: "localhost",
      port: 5432,
      database: "mydb",
    });
  });
  it("usa puerto 5432 por defecto", () => {
    expect(parseDbUrl("postgresql://user@dbhost/app").port).toBe(5432);
  });
});

describe("isLocalHost", () => {
  it("reconoce localhost e IPs de loopback", () => {
    expect(isLocalHost("localhost")).toBe(true);
    expect(isLocalHost("127.0.0.1")).toBe(true);
    expect(isLocalHost("::1")).toBe(true);
    expect(isLocalHost("18.216.160.60")).toBe(false);
    expect(isLocalHost("afiliaciones-prod-rds.xxx.rds.amazonaws.com")).toBe(false);
  });
});

describe("assertDistinctDatabases", () => {
  it("aborta si source == target", () => {
    const url = "postgresql://user:pass@localhost:5432/bdafiliacion";
    expect(() => assertDistinctDatabases(url, url)).toThrow(MigrationConfigError);
  });
  it("permite bases distintas", () => {
    expect(() =>
      assertDistinctDatabases(
        "postgresql://u:p@localhost:5432/bdafiliacion",
        "postgresql://u:p@localhost:5432/bd_afiliaciones_dev",
      ),
    ).not.toThrow();
  });
});

describe("assertSafeTarget", () => {
  it("bloquea un target remoto sin override", () => {
    expect(() =>
      assertSafeTarget("postgresql://u:p@afiliaciones-prod-rds.xxx.rds.amazonaws.com:5432/db", false),
    ).toThrow(MigrationConfigError);
  });
  it("permite remoto con override explícito", () => {
    expect(() =>
      assertSafeTarget("postgresql://u:p@afiliaciones-prod-rds.xxx.rds.amazonaws.com:5432/db", true),
    ).not.toThrow();
  });
  it("permite localhost siempre", () => {
    expect(() => assertSafeTarget("postgresql://u:p@localhost:5432/db", false)).not.toThrow();
  });
});

describe("resolveMigrationConfig", () => {
  it("resuelve configuración local válida", () => {
    const config = resolveMigrationConfig({
      MIGRATION_SOURCE_DATABASE_URL: "postgresql://u:p@localhost:5432/bdafiliacion",
      MIGRATION_TARGET_DATABASE_URL: "postgresql://u:p@localhost:5432/bd_afiliaciones_dev",
      MIGRATION_MODE: "dry-run",
      MIGRATION_BATCH_SIZE: "100",
    });
    expect(config.mode).toBe("dry-run");
    expect(config.batchSize).toBe(100);
  });

  it("bloquea source == target", () => {
    expect(() =>
      resolveMigrationConfig({
        MIGRATION_SOURCE_DATABASE_URL: "postgresql://u:p@localhost:5432/bdafiliacion",
        MIGRATION_TARGET_DATABASE_URL: "postgresql://u:p@localhost:5432/bdafiliacion",
      }),
    ).toThrow(MigrationConfigError);
  });

  it("bloquea target remoto (QA/PROD) sin override", () => {
    expect(() =>
      resolveMigrationConfig({
        MIGRATION_SOURCE_DATABASE_URL: "postgresql://u:p@localhost:5432/bdafiliacion",
        MIGRATION_TARGET_DATABASE_URL: "postgresql://u:p@afiliaciones-prod-rds.xxx.rds.amazonaws.com:5432/db",
      }),
    ).toThrow(MigrationConfigError);
  });

  it("rechaza modos inválidos", () => {
    expect(() =>
      resolveMigrationConfig({
        MIGRATION_SOURCE_DATABASE_URL: "postgresql://u:p@localhost:5432/a",
        MIGRATION_TARGET_DATABASE_URL: "postgresql://u:p@localhost:5432/b",
        MIGRATION_MODE: "nope",
      }),
    ).toThrow(MigrationConfigError);
  });
});
