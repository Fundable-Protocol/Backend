import type { EventHandler, HandlerFilter, HandlerResult, SorobanEventInput } from "./types.js";

/**
 * Thrown by {@link HandlerRegistry.dispatchOrThrow} when at least one
 * handler reports `{ ok: false }`. Carries every failed result so callers
 * can distinguish retriable from non-retriable failures: `retriable` is
 * true only when every failure is retriable (retrying the event can help);
 * a single non-retriable failure makes the whole dispatch non-retriable.
 */
export class HandlerFailedError extends Error {
  readonly failures: Extract<HandlerResult, { ok: false }>[];
  readonly retriable: boolean;

  constructor(failures: Extract<HandlerResult, { ok: false }>[]) {
    super(
      `Handler dispatch failed: ${failures.map((f) => f.error).join("; ")}`,
    );
    this.name = "HandlerFailedError";
    this.failures = failures;
    this.retriable = failures.every((f) => f.retriable);
  }
}

interface RegisteredHandler {
  filter: HandlerFilter;
  handler: EventHandler;
}

export class HandlerRegistry {
  private readonly entries: RegisteredHandler[] = [];

  register(filter: HandlerFilter, handler: EventHandler): this {
    this.entries.push({ filter, handler });
    return this;
  }

  matches(event: SorobanEventInput): EventHandler[] {
    return this.entries
      .filter(({ filter }) => {
        if (filter.contractId && filter.contractId !== event.contractId) {
          return false;
        }
        if (filter.topic && !event.topic.includes(filter.topic)) {
          return false;
        }
        if (filter.eventName && !event.topic.includes(filter.eventName)) {
          return false;
        }
        return true;
      })
      .map(({ handler }) => handler);
  }

  async dispatch(event: SorobanEventInput): Promise<HandlerResult[]> {
    const handlers = this.matches(event);
    return Promise.all(
      handlers.map((h) =>
        h(event).catch((err) => ({
          ok: false as const,
          error: err instanceof Error ? err.message : String(err),
          retriable: true,
        })),
      ),
    );
  }

  /**
   * Dispatch and throw {@link HandlerFailedError} if any handler result is
   * `{ ok: false }`. Use this on cursor-advancing paths (e.g. the poller):
   * a failed handler must halt cursor advancement, and returning results a
   * caller can ignore would let the cursor move past failed events.
   */
  async dispatchOrThrow(event: SorobanEventInput): Promise<HandlerResult[]> {
    const results = await this.dispatch(event);
    const failures = results.filter(
      (r): r is Extract<HandlerResult, { ok: false }> => !r.ok,
    );
    if (failures.length > 0) {
      throw new HandlerFailedError(failures);
    }
    return results;
  }
}
