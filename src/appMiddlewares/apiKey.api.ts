import type { NextFunction, Response } from "express";
import type { IRequest } from "../types/global";
import { sendError } from "../utils/apiResponse";
import { findActiveApiKeyByPrefix, touchApiKey } from "../components/v1/apiKey/apiKey.service";
import {
  API_KEY_PREFIX,
  API_KEY_PREFIX_LENGTH,
  hashApiKey,
  hasRequiredScopes,
  verifyApiKeyHash,
} from "../components/v1/apiKey/apiKey.utils";

type RateWindow = { count: number; resetAt: number };
const rateWindows = new Map<string, RateWindow>();
const WINDOW_MS = 60_000;
const DEFAULT_LIMIT = 120;

function consumeRateLimit(keyId: string, now = Date.now()): boolean {
  const configuredLimit = Number(process.env.API_KEY_RATE_LIMIT_PER_MINUTE ?? DEFAULT_LIMIT);
  const limit = Number.isSafeInteger(configuredLimit) && configuredLimit > 0
    ? configuredLimit
    : DEFAULT_LIMIT;
  const current = rateWindows.get(keyId);

  if (!current || current.resetAt <= now) {
    rateWindows.set(keyId, { count: 1, resetAt: now + WINDOW_MS });
    return true;
  }

  if (current.count >= limit) return false;
  current.count += 1;
  return true;
}

export const requireApiKey = (requiredScopes: string[] = []) =>
  async (req: IRequest, res: Response, next: NextFunction) => {
    const authorization = req.headers.authorization ?? "";
    const token = authorization.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length).trim()
      : "";

    if (!token.startsWith(API_KEY_PREFIX) || token.length <= API_KEY_PREFIX_LENGTH) {
      return sendError(res, 401, {
        code: "API_KEY_INVALID",
        message: "A valid API key is required",
      });
    }

    try {
      const prefix = token.slice(0, API_KEY_PREFIX_LENGTH);
      const apiKey = await findActiveApiKeyByPrefix(prefix);
      if (!apiKey) {
        return sendError(res, 401, {
          code: "API_KEY_INVALID",
          message: "A valid API key is required",
        });
      }

      const candidateHash = hashApiKey(token);
      if (!verifyApiKeyHash(candidateHash, apiKey.keyHash)) {
        return sendError(res, 401, {
          code: "API_KEY_INVALID",
          message: "A valid API key is required",
        });
      }

      if (!hasRequiredScopes(apiKey.scopes, requiredScopes)) {
        return sendError(res, 403, {
          code: "API_KEY_SCOPE_FORBIDDEN",
          message: "The API key does not have the required scope",
          details: { requiredScopes },
        });
      }

      if (!consumeRateLimit(apiKey.id)) {
        return sendError(res, 429, {
          code: "API_KEY_RATE_LIMITED",
          message: "API key rate limit exceeded",
        });
      }

      req.apiKey = {
        id: apiKey.id,
        ownerUserId: apiKey.userId,
        scopes: apiKey.scopes,
      };
      await touchApiKey(apiKey.id);
      return next();
    } catch {
      return sendError(res, 500, {
        code: "API_KEY_AUTH_FAILED",
        message: "Unable to authenticate API key",
      });
    }
  };
