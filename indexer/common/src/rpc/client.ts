import { rpc } from "@stellar/stellar-sdk";
import { type IndexerConfig, config } from "../config/index.js";

/**
 * Creates and configures a Soroban Server instance.
 * Accepts an explicit RPC URL, a validated {@link IndexerConfig}, or falls back
 * to `SOROBAN_RPC_URL` / default RPC configuration.
 */
export function createSorobanClient(
  rpcUrlOrConfig?: string | Pick<IndexerConfig, "sorobanRpcUrl">,
): rpc.Server {
  const rpcUrl =
    typeof rpcUrlOrConfig === "string"
      ? rpcUrlOrConfig
      : (rpcUrlOrConfig?.sorobanRpcUrl ?? process.env.SOROBAN_RPC_URL?.trim()) || config.RPC_URL;
  return new rpc.Server(rpcUrl);
}

export const sorobanClient = createSorobanClient();
