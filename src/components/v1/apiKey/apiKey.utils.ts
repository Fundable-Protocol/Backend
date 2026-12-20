import { createHmac, timingSafeEqual } from "node:crypto";

export const API_KEY_PREFIX = "fk_";
export const API_KEY_PREFIX_LENGTH = 12;

export function hashApiKey(key: string, pepper = process.env.HASH_PEPPER): string {
  if (!pepper || pepper.length < 16) {
    throw new Error("HASH_PEPPER must be configured with at least 16 characters");
  }

  return createHmac("sha256", pepper).update(key).digest("hex");
}

export function verifyApiKeyHash(candidate: string, expected: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(candidate) || !/^[a-f0-9]{64}$/i.test(expected)) {
    return false;
  }

  return timingSafeEqual(Buffer.from(candidate, "hex"), Buffer.from(expected, "hex"));
}

export function hasRequiredScopes(
  grantedScopes: readonly string[],
  requiredScopes: readonly string[],
): boolean {
  return requiredScopes.every((scope) => grantedScopes.includes(scope));
}
