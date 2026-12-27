import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { checkRecipients } from "../../../services/stellar/recipients";
import { Network } from "../../../types/enums";

describe("checkRecipients", () => {
  it("preserves order and identifies missing accounts and trustlines", async () => {
    const request = (async (url: string | URL | Request) => {
      const value = String(url);
      if (value.endsWith("/Gmissing")) return new Response("", { status: 404 });
      return Response.json({ balances: value.endsWith("/Gno-trust") ? [] : [{ asset_type: "credit_alphanum4", asset_code: "USD", asset_issuer: "Gissuer" }] });
    }) as typeof fetch;
    const result = await checkRecipients({ network: Network.TESTNET, assetCode: "USD", issuer: "Gissuer", addresses: ["Ggood", "Gmissing", "Gno-trust", "Ccontract"] }, request);
    assert.deepEqual(result.map((item) => item.status), ["ok", "missing_account", "missing_trustline", "ok"]);
  });
  it("does not require a trustline for native XLM", async () => {
    const request = (async () => Response.json({ balances: [] })) as typeof fetch;
    const result = await checkRecipients({ network: Network.MAINNET, assetCode: "XLM", issuer: "", addresses: ["Gaccount"] }, request);
    assert.equal(result[0]?.status, "ok");
  });
});
