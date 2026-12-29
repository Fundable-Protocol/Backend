import { isIP } from "node:net";
import { parse as parseToml } from "smol-toml";
import { z } from "zod";
import type { SupportedToken, TokenNetwork } from "../../config/tokens";
import { logWarn } from "../../utils/logger";

const HORIZON_URLS: Record<TokenNetwork, string> = {
  stellar_mainnet: "https://horizon.stellar.org",
  stellar_testnet: "https://horizon-testnet.stellar.org",
};

const REQUEST_TIMEOUT_MS = 5_000;
const HORIZON_MAX_BYTES = 64 * 1024;
const STELLAR_TOML_MAX_BYTES = 256 * 1024;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

const horizonAccountSchema = z.object({
  home_domain: z.string().optional(),
}).passthrough();

const issuerDocumentSchema = z.object({
  DOCUMENTATION: z.object({
    ORG_NAME: z.string().optional(),
  }).passthrough().optional(),
  CURRENCIES: z.array(z.unknown()).optional(),
}).passthrough();

const currencySchema = z.object({
  code: z.string().optional(),
  issuer: z.string().optional(),
  image: z.string().optional(),
  desc: z.string().optional(),
}).passthrough();

type IssuerDocument = z.infer<typeof issuerDocumentSchema>;
type CacheEntry = {
  expiresAt: number;
  value: Promise<IssuerDocument | null>;
};

export interface IssuerMetadata {
  organizationName?: string;
  description?: string;
  image?: string;
}

export interface IssuerMetadataServiceOptions {
  fetcher?: typeof fetch;
  cacheTtlMs?: number;
  timeoutMs?: number;
  maxTomlBytes?: number;
  now?: () => number;
}

export class IssuerMetadataService {
  private readonly fetcher: typeof fetch;
  private readonly cacheTtlMs: number;
  private readonly timeoutMs: number;
  private readonly maxTomlBytes: number;
  private readonly now: () => number;
  private readonly cache = new Map<string, CacheEntry>();

  constructor(options: IssuerMetadataServiceOptions = {}) {
    this.fetcher = options.fetcher ?? globalThis.fetch;
    this.cacheTtlMs = options.cacheTtlMs ?? CACHE_TTL_MS;
    this.timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
    this.maxTomlBytes = options.maxTomlBytes ?? STELLAR_TOML_MAX_BYTES;
    this.now = options.now ?? Date.now;
  }

  async getIssuerMetadata(
    network: TokenNetwork,
    token: SupportedToken,
  ): Promise<IssuerMetadata> {
    if (!token.issuer) {
      return {};
    }

    try {
      const document = await this.getDocument(network, token.issuer);
      if (!document) {
        return {};
      }

      const currency = document.CURRENCIES
        ?.map((entry) => currencySchema.safeParse(entry))
        .find(
          (result) =>
            result.success &&
            result.data.code === token.symbol &&
            result.data.issuer === token.issuer,
        );
      const organizationName = document.DOCUMENTATION?.ORG_NAME?.trim();
      const description =
        currency?.success ? currency.data.desc?.trim() : undefined;
      const image =
        currency?.success ? toHttpsUrl(currency.data.image) : undefined;

      return {
        ...(organizationName ? { organizationName } : {}),
        ...(description ? { description } : {}),
        ...(image ? { image } : {}),
      };
    } catch (error) {
      logWarn("Failed to resolve SEP-1 issuer metadata", {
        network,
        issuer: token.issuer,
        error: error instanceof Error ? error.message : String(error),
      });
      return {};
    }
  }

  clearCache(): void {
    this.cache.clear();
  }

  private async getDocument(
    network: TokenNetwork,
    issuer: string,
  ): Promise<IssuerDocument | null> {
    const key = `${network}:${issuer}`;
    const cached = this.cache.get(key);
    if (cached && cached.expiresAt > this.now()) {
      return cached.value;
    }
    if (cached) {
      this.cache.delete(key);
    }

    const value = this.loadDocument(network, issuer);
    if (this.cacheTtlMs <= 0) {
      return value;
    }

    const entry = { expiresAt: this.now() + this.cacheTtlMs, value };
    this.cache.set(key, entry);
    try {
      return await value;
    } catch (error) {
      if (this.cache.get(key) === entry) {
        this.cache.delete(key);
      }
      throw error;
    }
  }

  private async loadDocument(
    network: TokenNetwork,
    issuer: string,
  ): Promise<IssuerDocument | null> {
    const accountUrl = new URL(
      `/accounts/${encodeURIComponent(issuer)}`,
      HORIZON_URLS[network],
    );
    const accountText = await this.fetchText(
      accountUrl,
      HORIZON_MAX_BYTES,
      "application/json",
    );
    const account = horizonAccountSchema.safeParse(JSON.parse(accountText));
    if (!account.success) {
      throw new Error("Horizon returned an invalid account response");
    }
    if (!account.data.home_domain) {
      return null;
    }

    const tomlUrl = getStellarTomlUrl(account.data.home_domain);
    const tomlText = await this.fetchText(
      tomlUrl,
      this.maxTomlBytes,
      "text/plain, application/toml",
    );
    const document = issuerDocumentSchema.safeParse(parseToml(tomlText));
    if (!document.success) {
      throw new Error("Issuer returned an invalid stellar.toml document");
    }
    return document.data;
  }

  private async fetchText(
    url: URL,
    maxBytes: number,
    accept: string,
  ): Promise<string> {
    const response = await this.fetcher(url, {
      headers: { accept },
      redirect: "error",
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) {
      throw new Error(`Metadata request failed with HTTP ${response.status}`);
    }
    return readBoundedText(response, maxBytes);
  }
}

function getStellarTomlUrl(homeDomain: string): URL {
  let origin: URL;
  try {
    origin = new URL(`https://${homeDomain.trim()}`);
  } catch {
    throw new Error("Issuer returned an invalid home_domain");
  }

  const hostname = origin.hostname.toLowerCase().replace(/\.$/, "");
  const unbracketedHost = hostname.replace(/^\[|\]$/g, "");
  if (
    origin.protocol !== "https:" ||
    origin.username ||
    origin.password ||
    origin.port ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash ||
    !hostname.includes(".") ||
    isIP(unbracketedHost) ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new Error("Issuer returned an unsafe home_domain");
  }

  return new URL("/.well-known/stellar.toml", origin.origin);
}

function toHttpsUrl(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) {
      return undefined;
    }
    return url.toString();
  } catch {
    return undefined;
  }
}

async function readBoundedText(
  response: Response,
  maxBytes: number,
): Promise<string> {
  const contentLength = response.headers.get("content-length");
  if (contentLength !== null) {
    const length = Number(contentLength);
    if (!Number.isSafeInteger(length) || length < 0 || length > maxBytes) {
      throw new Error("Metadata response exceeds the allowed size");
    }
  }

  if (!response.body) {
    throw new Error("Metadata response has no body");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new Error("Metadata response exceeds the allowed size");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const content = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    content.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(content);
}

export const issuerMetadataService = new IssuerMetadataService();

export const enrichSupportedToken = async (
  network: TokenNetwork,
  token: SupportedToken,
): Promise<SupportedToken> => ({
  ...token,
  ...(await issuerMetadataService.getIssuerMetadata(network, token)),
});
