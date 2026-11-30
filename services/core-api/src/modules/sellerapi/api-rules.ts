// The seller API's pure rules (docs/design/seller-api.md §4.2): page cursors and the per-key rate
// limit (Q4).
import { AppError, type Clock } from '@platform/kernel';
import type { After } from './ports';

export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 100;
/** Q4: requests a minute per key, across the API. */
export const REQUESTS_PER_MINUTE = 300;
export const BATCH_MAX = 100;

const cursorInvalid = () => new AppError('CURSOR_INVALID', 422, 'This cursor is not one we gave.');

/** An opaque cursor for the row a page ended on. */
export const encodeCursor = (after: After): string =>
  Buffer.from(JSON.stringify([after.at.toISOString(), after.id]), 'utf8').toString('base64url');

export function decodeCursor(cursor: string | undefined): After | undefined {
  if (cursor === undefined) return undefined;
  if (cursor.length > 200) throw cursorInvalid();
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw cursorInvalid();
  }
  if (
    !Array.isArray(parsed) ||
    parsed.length !== 2 ||
    typeof parsed[0] !== 'string' ||
    typeof parsed[1] !== 'string' ||
    !/^[a-z]{2,4}_[0-9A-HJKMNP-TV-Z]{26}$/.test(parsed[1])
  ) {
    throw cursorInvalid();
  }
  const at = new Date(parsed[0]);
  if (Number.isNaN(at.getTime())) throw cursorInvalid();
  return { at, id: parsed[1] };
}

/** A page of `limit` rows asked for `limit + 1`: the rows, and the cursor when more follow. */
export function pageOf<T extends { id: string; updatedAt: Date }>(
  rows: readonly T[],
  limit: number,
): { rows: T[]; nextCursor: string | null } {
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    rows: page,
    nextCursor:
      rows.length > limit && last ? encodeCursor({ at: last.updatedAt, id: last.id }) : null,
  };
}

export interface RateDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Seconds until the window starts again. */
  resetSeconds: number;
}

/**
 * Q4: a fixed one-minute window per key, in process (as the services' other limits until Redis).
 * The map is bounded: the oldest window goes first.
 */
export function createRateLimiter(options: {
  clock: Clock;
  limit?: number;
  windowMs?: number;
  maxKeys?: number;
}) {
  const limit = options.limit ?? REQUESTS_PER_MINUTE;
  const windowMs = options.windowMs ?? 60_000;
  const maxKeys = options.maxKeys ?? 50_000;
  const windows = new Map<string, { start: number; count: number }>();
  return {
    take(key: string): RateDecision {
      const now = options.clock.now().getTime();
      const current = windows.get(key);
      const open = current && now - current.start < windowMs ? current : { start: now, count: 0 };
      const next = { start: open.start, count: open.count + 1 };
      windows.delete(key);
      if (windows.size >= maxKeys) windows.delete(windows.keys().next().value as string);
      windows.set(key, next);
      const resetSeconds = Math.max(1, Math.ceil((open.start + windowMs - now) / 1000));
      return {
        allowed: next.count <= limit,
        limit,
        remaining: Math.max(0, limit - next.count),
        resetSeconds,
      };
    },
  };
}

export type RateLimiter = ReturnType<typeof createRateLimiter>;

/** Q4: calls with a key from one address a minute, counted before the key is verified. */
export const CALLS_PER_MINUTE_PER_ADDRESS = 1_200;

/**
 * The guard authz runs before verifying a key (`limitApiKeyCaller`): a caller sending made-up keys
 * from one address is refused before any reaches Identity.
 */
export function apiKeyCallerLimit(options: { clock: Clock; limit?: number | undefined }) {
  const limiter = createRateLimiter({
    clock: options.clock,
    limit: options.limit ?? CALLS_PER_MINUTE_PER_ADDRESS,
  });
  return (request: { ip: string }): void => {
    const decision = limiter.take(`ip:${request.ip}`);
    if (!decision.allowed) {
      throw new AppError(
        'RATE_LIMITED',
        429,
        `Too many requests. Try again in ${decision.resetSeconds} seconds.`,
        { retryAfterSeconds: decision.resetSeconds },
      );
    }
  };
}

/**
 * offers.md §3.1 (TD-08a): why an item's term was kept out: seen before the offer's own. `rest`
 * says whether the item's other terms were still saved.
 */
export function staleMessage(
  stale: { term: 'stock' | 'price'; observedAt: Date; newerAt: Date },
  rest: boolean,
): string {
  const what = stale.term === 'stock' ? 'on hand' : 'price';
  const kept = `The ${what} seen at ${stale.observedAt.toISOString()} is older than the offer's (${stale.newerAt.toISOString()}), so it was recorded and not applied.`;
  return rest ? `${kept} The rest was saved.` : kept;
}
