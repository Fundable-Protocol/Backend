import { type StructuredLogger, logger as defaultLogger } from "../logger/index.js";

export interface StoppablePoller {
  stop(): Promise<void>;
}

export interface ReleasableLock {
  release(): Promise<void>;
}

export interface DestroyableDataSource {
  readonly isInitialized?: boolean;
  destroy(): Promise<void>;
}

export interface GracefulShutdownOptions {
  poller: StoppablePoller;
  dataSource?: DestroyableDataSource;
  advisoryLock?: ReleasableLock;
  /** Maximum milliseconds to wait for graceful shutdown before forcing exit(1). Defaults to 30_000. */
  timeoutMs?: number;
  /** Process exit function (defaults to `process.exit`). */
  exit?: (code: number) => void;
  logger?: StructuredLogger;
}

export interface GracefulShutdownController {
  shutdown(signal: string): Promise<void>;
  install(target?: Pick<NodeJS.Process, "on" | "off">): () => void;
}

export const DEFAULT_SHUTDOWN_TIMEOUT_MS = 30_000;

export function createGracefulShutdown(
  options: GracefulShutdownOptions,
): GracefulShutdownController {
  const timeoutMs = options.timeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const log = options.logger ?? defaultLogger;

  let activeShutdown: Promise<void> | null = null;

  const shutdown = (signal: string): Promise<void> => {
    if (activeShutdown) {
      return activeShutdown;
    }

    activeShutdown = (async () => {
      log.info("indexer-shutdown-started", { signal, timeoutMs });

      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        log.error("indexer-shutdown-timeout", { signal, timeoutMs });
        exit(1);
      }, timeoutMs);

      try {
        await options.poller.stop();
        if (options.advisoryLock) {
          await options.advisoryLock.release();
        }
        if (options.dataSource && options.dataSource.isInitialized !== false) {
          await options.dataSource.destroy();
        }
        clearTimeout(timer);
        if (!timedOut) {
          log.info("indexer-shutdown-complete", { signal });
          exit(0);
        }
      } catch (err) {
        clearTimeout(timer);
        if (!timedOut) {
          log.error("indexer-shutdown-failed", {
            signal,
            error: err instanceof Error ? err.message : String(err),
          });
          exit(1);
        }
      }
    })();

    return activeShutdown;
  };

  const install = (target: Pick<NodeJS.Process, "on" | "off"> = process): (() => void) => {
    const onSigterm = () => {
      void shutdown("SIGTERM");
    };
    const onSigint = () => {
      void shutdown("SIGINT");
    };
    target.on("SIGTERM", onSigterm);
    target.on("SIGINT", onSigint);
    return () => {
      target.off("SIGTERM", onSigterm);
      target.off("SIGINT", onSigint);
    };
  };

  return { shutdown, install };
}
