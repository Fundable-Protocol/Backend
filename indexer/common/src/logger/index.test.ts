import { describe, expect, test } from "vitest";
import {
  LOG_LEVEL_PRIORITY,
  type LogLevel,
  createLogger,
  resolveLogLevel,
  shouldLog,
} from "./index.js";

describe("structured logger", () => {
  test("resolves log level from INDEXER_LOG_LEVEL and falls back to info", () => {
    expect(resolveLogLevel(undefined, { INDEXER_LOG_LEVEL: "debug" })).toBe("debug");
    expect(resolveLogLevel(undefined, { INDEXER_LOG_LEVEL: "WARN" })).toBe("warn");
    expect(resolveLogLevel(undefined, { INDEXER_LOG_LEVEL: "  error  " })).toBe("error");
    expect(resolveLogLevel(undefined, { INDEXER_LOG_LEVEL: "invalid" })).toBe("info");
    expect(resolveLogLevel(undefined, {})).toBe("info");
    expect(resolveLogLevel("error", { INDEXER_LOG_LEVEL: "debug" })).toBe("error");
  });

  test("filters messages according to configured log level", () => {
    const levels: LogLevel[] = ["error", "warn", "info", "debug"];
    for (const configured of levels) {
      const emitted: Array<{ level: LogLevel; parsed: Record<string, unknown> }> = [];
      const log = createLogger({
        level: configured,
        now: () => "2026-01-01T00:00:00.000Z",
        write: (line, level) => {
          emitted.push({ level, parsed: JSON.parse(line) as Record<string, unknown> });
        },
      });

      log.error("err-msg", { code: 1 });
      log.warn("warn-msg", { code: 2 });
      log.info("info-msg", { code: 3 });
      log.debug("debug-msg", { code: 4 });

      const expectedCount = LOG_LEVEL_PRIORITY[configured] + 1;
      expect(emitted).toHaveLength(expectedCount);
      for (const entry of emitted) {
        expect(shouldLog(configured, entry.level)).toBe(true);
        expect(entry.parsed.timestamp).toBe("2026-01-01T00:00:00.000Z");
      }
    }
  });

  test("emits JSON with structured fields and merges child baseFields", () => {
    const lines: string[] = [];
    const root = createLogger({
      level: "debug",
      baseFields: { service: "streams" },
      now: () => "2026-01-01T00:00:00.000Z",
      write: (line) => lines.push(line),
    });

    const child = root.child({ contractId: "CSTREAM123" });
    child.info("stream-created", { ledger: 42, txHash: "tx-abc" });

    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? "{}")).toEqual({
      timestamp: "2026-01-01T00:00:00.000Z",
      level: "info",
      message: "stream-created",
      service: "streams",
      contractId: "CSTREAM123",
      ledger: 42,
      txHash: "tx-abc",
    });
  });
});
