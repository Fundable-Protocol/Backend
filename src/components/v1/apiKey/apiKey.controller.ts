import type { Response } from "express";
import type { IRequest } from "../../../types/global";
import { sendError, sendSuccess } from "../../../utils/apiResponse";
import { createApiKey, listApiKeys, revokeApiKey } from "./apiKey.service";

const isValidScope = (scope: unknown): scope is string =>
  typeof scope === "string" && /^[a-z][a-z0-9:_-]{1,63}$/.test(scope);

export async function createApiKeyController(req: IRequest, res: Response) {
  const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
  const scopes = req.body?.scopes;

  if (!req.auth?.userId) {
    return sendError(res, 401, { code: "AUTH_REQUIRED", message: "Authentication is required" });
  }
  if (!name || name.length > 100) {
    return sendError(res, 400, { code: "API_KEY_NAME_INVALID", message: "Name must contain 1 to 100 characters" });
  }
  if (!Array.isArray(scopes) || scopes.length === 0 || !scopes.every(isValidScope)) {
    return sendError(res, 400, { code: "API_KEY_SCOPES_INVALID", message: "Provide one or more valid scopes" });
  }

  try {
    const created = await createApiKey(req.auth.userId, name, [...new Set(scopes)]);
    return sendSuccess(res, {
      ...created.apiKey,
      key: created.plainTextKey,
      warning: "Copy this key now. It will not be shown again.",
    }, 201);
  } catch {
    return sendError(res, 500, { code: "API_KEY_CREATE_FAILED", message: "Unable to create API key" });
  }
}

export async function listApiKeysController(req: IRequest, res: Response) {
  if (!req.auth?.userId) {
    return sendError(res, 401, { code: "AUTH_REQUIRED", message: "Authentication is required" });
  }

  try {
    return sendSuccess(res, await listApiKeys(req.auth.userId));
  } catch {
    return sendError(res, 500, { code: "API_KEY_LIST_FAILED", message: "Unable to retrieve API keys" });
  }
}

export async function revokeApiKeyController(req: IRequest, res: Response) {
  if (!req.auth?.userId) {
    return sendError(res, 401, { code: "AUTH_REQUIRED", message: "Authentication is required" });
  }

  try {
    const id = (req.params as { id: string }).id;
    const revoked = await revokeApiKey(req.auth.userId, id);
    if (!revoked) {
      return sendError(res, 404, { code: "API_KEY_NOT_FOUND", message: "API key was not found" });
    }
    return sendSuccess(res, { id, revoked: true });
  } catch {
    return sendError(res, 500, { code: "API_KEY_REVOKE_FAILED", message: "Unable to revoke API key" });
  }
}
