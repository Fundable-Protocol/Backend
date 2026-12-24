import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_TESTNET_RPC_URL = "https://soroban-testnet.stellar.org";
const DEFAULT_LOOKBACK_LEDGERS = 10_000;
const DEFAULT_LIMIT = 100;

export interface RawSorobanEvent {
  type: string;
  ledger: number;
  ledgerClosedAt: string;
  contractId: string;
  id: string;
  pagingToken: string;
  topic: string[];
  value: string;
  inSuccessfulContractCall?: boolean;
  txHash?: string;
}

export interface GetEventsRpcResponse {
  jsonrpc: "2.0";
  id: number;
  result?: {
    events: RawSorobanEvent[];
    latestLedger: number;
  };
  error?: {
    code: number;
    message: string;
  };
}

export type FixtureDomain = "streams" | "distributions";

export const DOMAIN_EVENT_FIXTURE_MAP: Record<FixtureDomain, Record<string, string>> = {
  streams: {
    stream_created: "stream-created.json",
    stream_funded: "stream-funded.json",
    stream_withdrawal: "stream-withdrawal.json",
    stream_cancel: "stream-cancel.json",
  },
  distributions: {
    distribution_created: "distribution-created.json",
    distribution_paused: "distribution-paused.json",
    distribution_resumed: "distribution-resumed.json",
    tokens_claimed: "tokens-claimed.json",
  },
};

export function parseContractIds(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((id) => id.trim())
    .filter((id) => id.length > 0);
}

export function buildGetEventsRequest(
  startLedger: number,
  contractIds: string[],
  limit = DEFAULT_LIMIT,
): Record<string, unknown> {
  return {
    jsonrpc: "2.0",
    id: 1,
    method: "getEvents",
    params: {
      startLedger,
      filters: [
        {
          type: "contract",
          contractIds,
        },
      ],
      pagination: { limit },
    },
  };
}

async function fetchLatestLedger(rpcUrl: string): Promise<number> {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestLedger" }),
  });
  if (!res.ok) {
    throw new Error(`getLatestLedger failed with HTTP ${res.status}`);
  }
  const body = (await res.json()) as { result?: { sequence?: number } };
  const sequence = body.result?.sequence;
  if (typeof sequence !== "number") {
    throw new Error("getLatestLedger response missing result.sequence");
  }
  return sequence;
}

async function fetchDomainEvents(
  rpcUrl: string,
  startLedger: number,
  contractIds: string[],
): Promise<GetEventsRpcResponse> {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(buildGetEventsRequest(startLedger, contractIds)),
  });
  if (!res.ok) {
    throw new Error(`getEvents failed with HTTP ${res.status}`);
  }
  return (await res.json()) as GetEventsRpcResponse;
}

function writeFixture(filePath: string, payload: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

async function captureDomainFixtures(
  indexerRoot: string,
  rpcUrl: string,
  domain: FixtureDomain,
  contractIds: string[],
  startLedger: number,
): Promise<void> {
  if (contractIds.length === 0) {
    console.warn(`[capture-fixtures] Skipping ${domain}: no contract IDs configured`);
    return;
  }

  console.info(
    `[capture-fixtures] Querying ${domain} events from ${rpcUrl} starting at ledger ${startLedger}`,
  );
  const response = await fetchDomainEvents(rpcUrl, startLedger, contractIds);
  if (response.error) {
    throw new Error(`RPC error for ${domain}: ${response.error.message}`);
  }

  const events = response.result?.events ?? [];
  const fixtureDir = join(indexerRoot, domain, "test", "fixtures");
  const mapping = DOMAIN_EVENT_FIXTURE_MAP[domain];

  for (const [topicName, filename] of Object.entries(mapping)) {
    const matched = events.find((ev) =>
      ev.topic.some((t) => t.toLowerCase().includes(topicName.toLowerCase())),
    );
    if (!matched) {
      console.warn(`[capture-fixtures] No ${topicName} event found in ledger window for ${domain}`);
      continue;
    }

    const outPath = join(fixtureDir, filename);
    writeFixture(outPath, {
      network: "testnet",
      rpcMethod: "getEvents",
      capturedAt: new Date().toISOString(),
      latestLedger: response.result?.latestLedger ?? matched.ledger,
      rawEvent: matched,
    });
    console.info(`[capture-fixtures] Wrote ${outPath}`);
  }
}

async function main(): Promise<void> {
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const indexerRoot = resolve(scriptDir, "..");

  const rpcUrl = process.env.SOROBAN_RPC_URL?.trim() || DEFAULT_TESTNET_RPC_URL;
  const streamsContracts = parseContractIds(process.env.STREAMS_CONTRACT_IDS);
  const distributionsContracts = parseContractIds(process.env.DISTRIBUTIONS_CONTRACT_IDS);

  if (streamsContracts.length === 0 && distributionsContracts.length === 0) {
    console.error(
      "Set STREAMS_CONTRACT_IDS and/or DISTRIBUTIONS_CONTRACT_IDS (comma-separated) before running capture-fixtures.ts",
    );
    process.exit(1);
  }

  const explicitStart = process.env.START_LEDGER
    ? Number.parseInt(process.env.START_LEDGER, 10)
    : undefined;
  const lookback = process.env.LOOKBACK_LEDGERS
    ? Number.parseInt(process.env.LOOKBACK_LEDGERS, 10)
    : DEFAULT_LOOKBACK_LEDGERS;

  const startLedger =
    explicitStart && Number.isFinite(explicitStart)
      ? explicitStart
      : Math.max(1, (await fetchLatestLedger(rpcUrl)) - lookback);

  await captureDomainFixtures(indexerRoot, rpcUrl, "streams", streamsContracts, startLedger);
  await captureDomainFixtures(
    indexerRoot,
    rpcUrl,
    "distributions",
    distributionsContracts,
    startLedger,
  );
}

if (import.meta.main) {
  main().catch((err) => {
    console.error("[capture-fixtures] Failed:", err);
    process.exit(1);
  });
}
