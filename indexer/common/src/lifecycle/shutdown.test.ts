import { EventEmitter } from "node:events";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createLogger } from "../logger/index.js";
import { createGracefulShutdown } from "./shutdown.js";

describe("createGracefulShutdown", () => {
  const silentLogger = createLogger({ level: "error", write: () => {} });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("stops poller, releases advisory lock, closes DataSource, and exits 0 on SIGTERM", async () => {
    const callOrder: string[] = [];
    const poller = {
      stop: vi.fn(async () => {
        callOrder.push("poller.stop");
      }),
    };
    const advisoryLock = {
      release: vi.fn(async () => {
        callOrder.push("lock.release");
      }),
    };
    const dataSource = {
      isInitialized: true,
      destroy: vi.fn(async () => {
        callOrder.push("dataSource.destroy");
      }),
    };
    const exit = vi.fn();

    const controller = createGracefulShutdown({
      poller,
      advisoryLock,
      dataSource,
      timeoutMs: 5_000,
      exit,
      logger: silentLogger,
    });

    const fakeProcess = new EventEmitter();
    const uninstall = controller.install(fakeProcess as unknown as NodeJS.Process);

    fakeProcess.emit("SIGTERM");
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));

    expect(callOrder).toEqual(["poller.stop", "lock.release", "dataSource.destroy"]);
    uninstall();
  });

  test("forces non-zero exit when graceful shutdown exceeds timeout", async () => {
    vi.useFakeTimers();

    const poller = {
      // Never resolves to simulate a hung shutdown
      stop: vi.fn(() => new Promise<void>(() => {})),
    };
    const dataSource = {
      isInitialized: true,
      destroy: vi.fn().mockResolvedValue(undefined),
    };
    const exit = vi.fn();

    const controller = createGracefulShutdown({
      poller,
      dataSource,
      timeoutMs: 1_500,
      exit,
      logger: silentLogger,
    });

    void controller.shutdown("SIGINT");

    expect(exit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_499);
    expect(exit).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
  });
});
