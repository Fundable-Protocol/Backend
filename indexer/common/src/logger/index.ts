export type LogLevel = "error" | "warn" | "info" | "debug";

export type LogFields = Record<string, unknown>;

export const LOG_LEVEL_PRIORITY: Record<LogLevel, number> = {
  error: 0,
  warn: 1,
  info: 2,
  debug: 3,
};

export interface StructuredLogger {
  readonly level: LogLevel;
  error(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  debug(message: string, fields?: LogFields): void;
  child(baseFields: LogFields): StructuredLogger;
}

export interface LoggerOptions {
  /** Explicit log level; overrides `INDEXER_LOG_LEVEL` when provided. */
  level?: LogLevel;
  /** Environment object to read `INDEXER_LOG_LEVEL` from (defaults to `process.env`). */
  env?: NodeJS.ProcessEnv;
  /** Default fields attached to every emitted log entry. */
  baseFields?: LogFields;
  /** Custom line writer (defaults to `process.stdout`/`process.stderr`). */
  write?: (line: string, level: LogLevel) => void;
  /** Custom clock for deterministic tests (defaults to `() => new Date().toISOString()`). */
  now?: () => string;
}

export function resolveLogLevel(level?: LogLevel, env: NodeJS.ProcessEnv = process.env): LogLevel {
  if (level && level in LOG_LEVEL_PRIORITY) {
    return level;
  }
  const raw = env.INDEXER_LOG_LEVEL?.trim().toLowerCase();
  if (raw === "error" || raw === "warn" || raw === "info" || raw === "debug") {
    return raw;
  }
  return "info";
}

export function shouldLog(configuredLevel: LogLevel, messageLevel: LogLevel): boolean {
  return LOG_LEVEL_PRIORITY[messageLevel] <= LOG_LEVEL_PRIORITY[configuredLevel];
}

function defaultWrite(line: string, level: LogLevel): void {
  if (level === "error" || level === "warn") {
    process.stderr.write(`${line}\n`);
  } else {
    process.stdout.write(`${line}\n`);
  }
}

/**
 * Create a lightweight JSON structured logger for indexer packages.
 *
 * Honors `INDEXER_LOG_LEVEL` (`error` | `warn` | `info` | `debug`, default `info`)
 * and emits one JSON object per line without using `console.*`.
 */
export function createLogger(options: LoggerOptions = {}): StructuredLogger {
  const configuredLevel = resolveLogLevel(options.level, options.env);
  const baseFields: LogFields = options.baseFields ? { ...options.baseFields } : {};
  const write = options.write ?? defaultWrite;
  const now = options.now ?? (() => new Date().toISOString());

  const emit = (messageLevel: LogLevel, message: string, fields?: LogFields): void => {
    if (!shouldLog(configuredLevel, messageLevel)) {
      return;
    }
    const record: Record<string, unknown> = {
      timestamp: now(),
      level: messageLevel,
      message,
      ...baseFields,
      ...(fields ?? {}),
    };
    write(JSON.stringify(record), messageLevel);
  };

  return {
    level: configuredLevel,
    error: (message: string, fields?: LogFields) => emit("error", message, fields),
    warn: (message: string, fields?: LogFields) => emit("warn", message, fields),
    info: (message: string, fields?: LogFields) => emit("info", message, fields),
    debug: (message: string, fields?: LogFields) => emit("debug", message, fields),
    child: (childFields: LogFields) =>
      createLogger({
        level: configuredLevel,
        baseFields: { ...baseFields, ...childFields },
        write,
        now,
      }),
  };
}

/** Shared default indexer logger reading `INDEXER_LOG_LEVEL` from `process.env`. */
export const logger: StructuredLogger = createLogger();
