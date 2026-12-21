import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadConfig } from "../config/schema.js";

const validEnvironment = {
  PORT: "4100",
  DATABASE_URL: "postgres://user:password@localhost:5432/fundable",
  DATABASE_PORT: "5432",
  JWT_SECRET: "a-secure-test-secret-that-is-long-enough",
  HASH_PEPPER: "a-valid-hash-pepper-value",
  NODE_ENV: "production",
};

describe("config schema", () => {
  it("loads valid values and coerces numeric environment variables", () => {
    const config = loadConfig(validEnvironment);
    assert.equal(config.PORT, 4100);
    assert.equal(config.DATABASE_PORT, 5432);
    assert.equal(config.NODE_ENV, "production");
    assert.equal(config.dbConfigs.DATABASE_HOST, "localhost");
    assert.equal(config.authConfig.jwtSecret, validEnvironment.JWT_SECRET);
  });

  it("rejects JWT secrets shorter than 32 characters", () => {
    assert.throws(() => loadConfig({ ...validEnvironment, JWT_SECRET: "short" }), /JWT_SECRET/);
  });

  it("rejects an invalid database URL", () => {
    assert.throws(() => loadConfig({ ...validEnvironment, DATABASE_URL: "not-a-url" }), /DATABASE_URL/);
  });

  it("defaults PORT and NODE_ENV when omitted", () => {
    const { PORT: _port, NODE_ENV: _nodeEnv, ...environment } = validEnvironment;
    const config = loadConfig(environment);
    assert.equal(config.PORT, 3000);
    assert.equal(config.NODE_ENV, "development");
  });

  it("rejects a hash pepper shorter than 16 characters", () => {
    assert.throws(() => loadConfig({ ...validEnvironment, HASH_PEPPER: "short" }), /HASH_PEPPER/);
  });

  it("rejects unsupported NODE_ENV values", () => {
    assert.throws(() => loadConfig({ ...validEnvironment, NODE_ENV: "test" }), /NODE_ENV/);
  });
});
