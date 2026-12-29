import { z } from "zod"

export const TOKEN_NETWORKS = ["stellar_mainnet", "stellar_testnet"] as const
export type TokenNetwork = (typeof TOKEN_NETWORKS)[number]

export interface SupportedToken {
  contractId: string
  symbol: string
  decimals: number
  name: string
  issuer?: string
  organizationName?: string
  description?: string
  image?: string
}

const tokenSchema = z.object({
  contractId: z.string().regex(/^C[A-Z2-7]{55}$/, "contractId must be a Stellar contract id"),
  symbol: z.string().min(1).max(12),
  decimals: z.number().int().min(0).max(18),
  name: z.string().min(1),
  issuer: z.string().regex(/^G[A-Z2-7]{55}$/, "issuer must be a Stellar account id").optional(),
})
const registrySchema = z.strictObject({
  stellar_mainnet: z.array(tokenSchema).optional(),
  stellar_testnet: z.array(tokenSchema).optional(),
})

export const DEFAULT_TOKEN_REGISTRY: Record<TokenNetwork, SupportedToken[]> = {
  stellar_mainnet: [
    { contractId: "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA", symbol: "XLM", decimals: 7, name: "Stellar Lumens" },
    { contractId: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75", symbol: "USDC", decimals: 7, name: "USD Coin", issuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN" },
  ],
  stellar_testnet: [
    { contractId: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC", symbol: "XLM", decimals: 7, name: "Stellar Lumens" },
    { contractId: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA", symbol: "USDC", decimals: 7, name: "USD Coin", issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5" },
  ],
}

export const loadTokenRegistry = (rawOverride = process.env.SUPPORTED_TOKENS_JSON): Record<TokenNetwork, SupportedToken[]> => {
  const registry: Record<TokenNetwork, SupportedToken[]> = {
    stellar_mainnet: [...DEFAULT_TOKEN_REGISTRY.stellar_mainnet],
    stellar_testnet: [...DEFAULT_TOKEN_REGISTRY.stellar_testnet],
  }
  if (!rawOverride) return registry
  let parsed: unknown
  try { parsed = JSON.parse(rawOverride) }
  catch { throw new Error("SUPPORTED_TOKENS_JSON is not valid JSON") }
  const result = registrySchema.safeParse(parsed)
  if (!result.success)
    throw new Error(`SUPPORTED_TOKENS_JSON is invalid: ${result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`)
  for (const network of TOKEN_NETWORKS) {
    for (const token of result.data[network] ?? []) {
      const idx = registry[network].findIndex((t) => t.symbol === token.symbol)
      if (idx >= 0) registry[network][idx] = token
      else registry[network].push(token)
    }
  }
  return registry
}

// Validated at startup: invalid override JSON fails boot with a clear message.
export const tokenRegistry = loadTokenRegistry()

export const isTokenNetwork = (value: unknown): value is TokenNetwork =>
  typeof value === "string" && (TOKEN_NETWORKS as readonly string[]).includes(value)

export const getTokensForNetwork = (network: TokenNetwork): SupportedToken[] =>
  tokenRegistry[network].map((t) => ({ ...t }))
