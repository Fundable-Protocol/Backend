import test from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";

import { createGracefulShutdown } from "../utils/gracefulShutdown";

const silentLogger = { info: () => {}, error: () => {} };

const fakeServer = (closeImpl?: (cb: (err?: Error) => void) => void) =>
  ({
    close: (cb: (err?: Error) => void) =>
      closeImpl ? closeImpl(cb) : cb(),
    closeIdleConnections: () => {},
  }) as unknown as Server;

test("graceful shutdown closes server and DB, then exits 0", async () => {
  const calls: string[] = [];
  let exitCode: number | undefined;
  const shutdown = createGracefulShutdown({
    getServer: () =>
      fakeServer((cb) => {
        calls.push("server.close");
        cb();
      }),
    dataSource: {
      isInitialized: true,
      destroy: async () => {
        calls.push("dataSource.destroy");
      },
    },
    logger: silentLogger,
    exit: (code) => {
      exitCode = code;
    },
  });

  await shutdown("SIGTERM");

  assert.deepEqual(calls, ["server.close", "dataSource.destroy"]);
  assert.equal(exitCode, 0);
});

test("graceful shutdown exits 1 when DB destroy fails", async () => {
  let exitCode: number | undefined;
  const shutdown = createGracefulShutdown({
    getServer: () => fakeServer(),
    dataSource: {
      isInitialized: true,
      destroy: async () => {
        throw new Error("pool stuck");
      },
    },
    logger: silentLogger,
    exit: (code) => {
      exitCode = code;
    },
  });

  await shutdown("SIGINT");

  assert.equal(exitCode, 1);
});

test("graceful shutdown skips uninitialized DB and is idempotent", async () => {
  let destroyCalls = 0;
  const exits: number[] = [];
  const shutdown = createGracefulShutdown({
    getServer: () => undefined,
    dataSource: {
      isInitialized: false,
      destroy: async () => {
        destroyCalls += 1;
      },
    },
    logger: silentLogger,
    exit: (code) => exits.push(code),
  });

  await shutdown("SIGTERM");
  await shutdown("SIGTERM");

  assert.equal(destroyCalls, 0);
  assert.deepEqual(exits, [0]);
});

test("forced timeout exits non-zero when shutdown hangs", async () => {
  let exitCode: number | undefined;
  const shutdown = createGracefulShutdown({
    // Server never finishes closing (hung in-flight request).
    getServer: () => fakeServer(() => {}),
    dataSource: { isInitialized: false, destroy: async () => {} },
    logger: silentLogger,
    timeoutMs: 20,
    exit: (code) => {
      exitCode = code;
    },
  });

  void shutdown("SIGTERM");
  await new Promise((resolve) => setTimeout(resolve, 60));

  assert.equal(exitCode, 1);
});
