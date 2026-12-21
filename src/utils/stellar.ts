import { Network } from "../types/enums";

export type StellarExplorerKind = "tx" | "account" | "contract";

/** Build a stellar.expert URL for a supported Stellar network and resource. */
export const explorerUrl = (
  network: Network | string,
  kind: StellarExplorerKind,
  id: string,
): string | undefined => {
  if (!id.trim()) return undefined;
  const networkPath = network === Network.TESTNET ? "testnet" : network === Network.MAINNET ? "public" : undefined;
  if (!networkPath) return undefined;
  return `https://stellar.expert/explorer/${networkPath}/${kind}/${encodeURIComponent(id)}`;
};
