import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { hashApiKey, hasRequiredScopes, verifyApiKeyHash } from "../components/v1/apiKey/apiKey.utils";

describe("API key utilities", () => {
  it("hashes key material with the configured pepper and verifies it safely", () => {
    const key = "fk_test-secret";
    const hash = hashApiKey(key, "a-secure-test-pepper-value");
    assert.equal(verifyApiKeyHash(hash, hash), true);
    assert.equal(verifyApiKeyHash(hashApiKey("different", "a-secure-test-pepper-value"), hash), false);
  });

  it("requires every requested scope to be granted", () => {
    assert.equal(hasRequiredScopes(["payroll:read", "payroll:write"], ["payroll:read"]), true);
    assert.equal(hasRequiredScopes(["payroll:read"], ["payroll:read", "payroll:write"]), false);
    assert.equal(hasRequiredScopes(["payroll:read"], []), true);
  });
});
