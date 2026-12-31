import { SorobanPoller } from "../poller/index.js";

export type BackfillDomain = "streams" | "distributions";

export interface BackfillOptions {
  domain: BackfillDomain;
  from: number;
  to: number;
  batchSize: number;
}

const MAX_LEDGER = 2_147_483_647;

export function validateBackfillOptions(options: BackfillOptions): BackfillOptions {
  if (options.domain !== "streams" && options.domain !== "distributions") {
    throw new Error("--domain must be streams or distributions");
  }
  for (const [name, value] of [
    ["from", options.from],
    ["to", options.to],
  ] as const) {
    if (!Number.isSafeInteger(value) || value < 1 || value > MAX_LEDGER) {
      throw new Error(`--${name} must be an integer between 1 and ${MAX_LEDGER}`);
    }
  }
  if (options.from > options.to) throw new Error("--from must be at most --to");
  if (
    !Number.isSafeInteger(options.batchSize) ||
    options.batchSize < 1 ||
    options.batchSize > 10000
  ) {
    throw new Error("--batch-size must be an integer between 1 and 10000");
  }
  return options;
}

export function parseBackfillArgs(args: string[]): BackfillOptions {
  const values = new Map<string, string>();
  const allowed = new Set(["domain", "from", "to", "batch-size"]);
  for (let i = 0; i < args.length; i++) {
    const match = /^--([^=]+)(?:=(.*))?$/.exec(args[i] ?? "");
    const key = match?.[1];
    if (!key || !allowed.has(key) || values.has(key))
      throw new Error("Unknown or repeated argument");
    const value = match?.[2] ?? args[++i];
    if (!value || value.startsWith("--")) throw new Error(`Missing value for --${key}`);
    values.set(key, value);
  }
  const integer = (key: string, fallback?: number): number => {
    const value = values.get(key);
    if (value === undefined && fallback !== undefined) return fallback;
    if (!value || !/^\d+$/.test(value)) throw new Error(`--${key} must be an integer`);
    return Number(value);
  };
  return validateBackfillOptions({
    domain: values.get("domain") as BackfillDomain,
    from: integer("from"),
    to: integer("to"),
    batchSize: integer("batch-size", 100),
  });
}

export interface BackfillDependencies<T> {
  fetchEvents: (start: number, end: number) => Promise<T[]>;
  processEvent: (event: T) => Promise<void>;
  onBatch?: (end: number) => void;
}

/** Replay inclusive ledger ranges without reading or writing the live cursor. */
export async function runBackfill<T>(
  options: BackfillOptions,
  deps: BackfillDependencies<T>,
  poller = new SorobanPoller(),
): Promise<void> {
  validateBackfillOptions(options);
  for (let start = options.from; start <= options.to; start += options.batchSize) {
    const end = Math.min(start + options.batchSize - 1, options.to);
    const result = await poller.processLedgerRange(
      start,
      end,
      deps.fetchEvents,
      deps.processEvent,
      async () => {
        /* Backfill never updates the forward cursor. */
      },
    );
    if (!result.success) throw result.error ?? new Error(`Backfill failed at ledger ${start}`);
    deps.onBatch?.(end);
  }
}
