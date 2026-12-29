import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { IssuerMetadataService } from "../services/stellar/issuerMetadata.service";
import type { SupportedToken } from "../config/tokens";

const tomlFixture = await readFile(
  new URL("./fixtures/issuer.stellar.toml", import.meta.url),
  "utf8",
);

const token: SupportedToken = {
  contractId: `C${"A".repeat(55)}`,
  symbol: "USDC",
  decimals: 7,
  name: "USD Coin",
  issuer: "GISSUER",
};

const fetcherFor = (
  toml: string = tomlFixture,
  homeDomain = "issuer.example",
  calls: string[] = [],
): typeof fetch =>
  async (input) => {
    const url =
      input instanceof Request
        ? new URL(input.url)
        : new URL(input.toString());
    calls.push(url.toString());
    if (url.pathname.startsWith("/accounts/")) {
      return Response.json({ home_domain: homeDomain });
    }
    return new Response(toml);
  };

test("reads and caches metadata for the exact code and issuer", async () => {
  const calls: string[] = [];
  const service = new IssuerMetadataService({
    fetcher: fetcherFor(tomlFixture, "issuer.example", calls),
  });

  assert.deepEqual(
    await service.getIssuerMetadata("stellar_testnet", token),
    {
      organizationName: "Example Issuer",
      description: "US Dollar Coin",
      image: "https://issuer.example/usdc.png",
    },
  );
  await service.getIssuerMetadata("stellar_testnet", token);

  assert.deepEqual(calls, [
    "https://horizon-testnet.stellar.org/accounts/GISSUER",
    "https://issuer.example/.well-known/stellar.toml",
  ]);
});

test("does not apply currency metadata unless both code and issuer match", async () => {
  const service = new IssuerMetadataService({
    fetcher: fetcherFor(),
  });

  assert.deepEqual(
    await service.getIssuerMetadata("stellar_testnet", {
      ...token,
      issuer: "GNOMATCH",
    }),
    {
      organizationName: "Example Issuer",
    },
  );
  assert.deepEqual(
    await service.getIssuerMetadata("stellar_testnet", {
      ...token,
      symbol: "EURC",
      issuer: "GOTHER",
    }),
    { organizationName: "Example Issuer" },
  );
});

test("omits metadata on fetch or size failures without throwing", async () => {
  const failed = new IssuerMetadataService({
    fetcher: async () => {
      throw new Error("Horizon unavailable");
    },
  });
  assert.deepEqual(
    await failed.getIssuerMetadata("stellar_testnet", token),
    {},
  );

  const oversized = new IssuerMetadataService({
    maxTomlBytes: 10,
    fetcher: fetcherFor(tomlFixture),
  });
  assert.deepEqual(
    await oversized.getIssuerMetadata("stellar_testnet", token),
    {},
  );
});

test("rejects unsafe home domains and only issues HTTPS requests", async () => {
  const calls: string[] = [];
  const service = new IssuerMetadataService({
    fetcher: fetcherFor(tomlFixture, "localhost", calls),
  });

  assert.deepEqual(
    await service.getIssuerMetadata("stellar_testnet", token),
    {},
  );
  assert.deepEqual(calls, [
    "https://horizon-testnet.stellar.org/accounts/GISSUER",
  ]);
});
