import { randomBytes } from "node:crypto";
import { IsNull } from "typeorm";
import AppDataSource from "../../../config/persistence/data-source";
import { ApiKeyEntity } from "./apiKey.entity";
import {
  API_KEY_PREFIX,
  API_KEY_PREFIX_LENGTH,
  hashApiKey,
} from "./apiKey.utils";

const apiKeyRepository = () => AppDataSource.getRepository(ApiKeyEntity);

export type PublicApiKey = Pick<
  ApiKeyEntity,
  "id" | "name" | "prefix" | "scopes" | "lastUsedAt" | "revokedAt" | "createdAt"
>;

export async function createApiKey(
  userId: string,
  name: string,
  scopes: string[],
): Promise<{ apiKey: PublicApiKey; plainTextKey: string }> {
  const plainTextKey = API_KEY_PREFIX + randomBytes(32).toString("base64url");
  const entity = apiKeyRepository().create({
    userId,
    name,
    keyHash: hashApiKey(plainTextKey),
    prefix: plainTextKey.slice(0, API_KEY_PREFIX_LENGTH),
    scopes,
    lastUsedAt: null,
    revokedAt: null,
  });

  const saved = await apiKeyRepository().save(entity);
  const { keyHash: _secretHash, ...apiKey } = saved;
  return { apiKey, plainTextKey };
}

export async function listApiKeys(userId: string): Promise<PublicApiKey[]> {
  const keys = await apiKeyRepository().find({
    where: { userId },
    order: { createdAt: "DESC" },
  });

  return keys.map(({ keyHash: _secretHash, ...apiKey }) => apiKey);
}

export async function revokeApiKey(userId: string, id: string): Promise<boolean> {
  const repository = apiKeyRepository();
  const key = await repository.findOne({ where: { id, userId } });
  if (!key) return false;
  if (key.revokedAt) return true;

  key.revokedAt = new Date();
  await repository.save(key);
  return true;
}

export async function findActiveApiKeyByPrefix(
  prefix: string,
): Promise<ApiKeyEntity | null> {
  return apiKeyRepository().findOne({
    where: { prefix, revokedAt: IsNull() },
    select: ["id", "userId", "name", "keyHash", "prefix", "scopes", "lastUsedAt", "revokedAt", "createdAt"],
  });
}

export async function touchApiKey(id: string): Promise<void> {
  await apiKeyRepository().update({ id }, { lastUsedAt: new Date() });
}
