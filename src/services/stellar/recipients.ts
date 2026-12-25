import { Network } from "../../types/enums";

export type RecipientCheckStatus = "ok" | "missing_account" | "missing_trustline";
export interface RecipientCheckResult { address: string; status: RecipientCheckStatus }
export interface RecipientCheckInput { network: Network.MAINNET | Network.TESTNET; assetCode: string; issuer: string; addresses: string[] }

const HORIZON_URLS: Record<Network.MAINNET | Network.TESTNET, string> = {
  [Network.MAINNET]: "https://horizon.stellar.org",
  [Network.TESTNET]: "https://horizon-testnet.stellar.org",
};
const CONCURRENCY = 5;

async function checkOne(input: RecipientCheckInput, address: string, request: typeof fetch): Promise<RecipientCheckResult> {
  // Contract addresses are SACs/contracts, not classic Stellar accounts.
  if (address.startsWith("C")) return { address, status: "ok" };

  const response = await request(
    `${HORIZON_URLS[input.network]}/accounts/${encodeURIComponent(address)}`,
    { headers: { accept: "application/json" } },
  );
  if (response.status === 404) return { address, status: "missing_account" };
  if (!response.ok) throw new Error(`Horizon request failed with status ${response.status}`);

  if (input.assetCode.toUpperCase() === "XLM" || input.assetCode.toLowerCase() === "native") {
    return { address, status: "ok" };
  }

  const account = await response.json() as { balances?: Array<{ asset_type?: string; asset_code?: string; asset_issuer?: string }> };
  const hasTrustline = (account.balances ?? []).some((balance) =>
    balance.asset_type !== "native" &&
    balance.asset_code === input.assetCode &&
    balance.asset_issuer === input.issuer,
  );
  return { address, status: hasTrustline ? "ok" : "missing_trustline" };
}

/** Checks recipients with bounded Horizon concurrency and preserves input order. */
export async function checkRecipients(
  input: RecipientCheckInput,
  request: typeof fetch = fetch,
): Promise<RecipientCheckResult[]> {
  const results = new Array<RecipientCheckResult>(input.addresses.length);
  let nextIndex = 0;
  const worker = async (): Promise<void> => {
    while (true) {
      const index = nextIndex++;
      if (index >= input.addresses.length) return;
      const address = input.addresses[index];
      if (address === undefined) continue;
      results[index] = await checkOne(input, address, request);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, input.addresses.length) }, () => worker()));
  return results;
}
