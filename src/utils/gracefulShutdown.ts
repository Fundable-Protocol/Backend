import type { Server } from 'node:http';

export interface ShutdownLogger {
    info: (message: string) => void;
    error: (message: string, meta?: unknown) => void;
}

export interface ShutdownDataSource {
    isInitialized: boolean;
    destroy: () => Promise<void>;
}

export interface GracefulShutdownOptions {
    /** Returns the HTTP server once listening, or undefined before startup. */
    getServer: () => Server | undefined;
    dataSource: ShutdownDataSource;
    logger: ShutdownLogger;
    /** Max time to drain before forcing a non-zero exit. Default 10s. */
    timeoutMs?: number;
    /** Injectable for tests. Defaults to process.exit. */
    exit?: (code: number) => void;
}

/**
 * Builds an idempotent SIGTERM/SIGINT handler that:
 *  1. stops accepting new HTTP connections and drains in-flight requests
 *     (`server.close`),
 *  2. closes the database pool (`AppDataSource.destroy()`) when initialized,
 *  3. exits 0 on a clean shutdown, or 1 if shutdown errors or exceeds
 *     `timeoutMs` (forced timeout), so orchestrators see the failure.
 *
 * A second signal while shutdown is already in progress is ignored.
 */
export const createGracefulShutdown = (
    options: GracefulShutdownOptions
): ((signal: string) => Promise<void>) => {
    const timeoutMs = options.timeoutMs ?? 10_000;
    const exit = options.exit ?? ((code: number) => process.exit(code));
    let shuttingDown = false;

    return async (signal: string): Promise<void> => {
        if (shuttingDown) {
            options.logger.info(
                `${signal} received again; shutdown already in progress`
            );
            return;
        }
        shuttingDown = true;
        options.logger.info(
            `${signal} received; starting graceful shutdown...`
        );

        const forceTimer = setTimeout(() => {
            options.logger.error(
                `Graceful shutdown timed out after ${timeoutMs}ms; forcing exit`
            );
            exit(1);
        }, timeoutMs);
        // Do not let the timer itself keep a drained process alive.
        forceTimer.unref?.();

        try {
            const server = options.getServer();
            if (server) {
                await new Promise<void>((resolve, reject) => {
                    server.close((err) =>
                        err ? reject(err) : resolve()
                    );
                    // Drop idle keep-alive sockets so close() can finish
                    // once in-flight requests complete.
                    server.closeIdleConnections?.();
                });
                options.logger.info('HTTP server closed');
            }

            if (options.dataSource.isInitialized) {
                await options.dataSource.destroy();
                options.logger.info('Database connection closed');
            }

            clearTimeout(forceTimer);
            options.logger.info('Graceful shutdown complete');
            exit(0);
        } catch (error) {
            clearTimeout(forceTimer);
            options.logger.error('Error during graceful shutdown', error);
            exit(1);
        }
    };
};
