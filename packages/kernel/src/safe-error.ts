// Errors made safe to log and report (PRD §16, compliance note §5.7). Database errors carry the
// values of the failing statement: Drizzle's `DrizzleQueryError` puts every bound parameter in
// its message, and PostgreSQL's `detail` repeats the row ("Failing row contains (…)") or the key
// ("Key (…)=(…) already exists"). Logs, traces and error reports keep the query shape, the error
// code and the constraint, which are what a fix needs, and never the values.
import { MASK } from './pii';

/** PostgreSQL error fields that name things, never hold data. */
const PG_FIELDS = [
  'code',
  'severity',
  'constraint',
  'table',
  'column',
  'schema',
  'dataType',
  'routine',
] as const;

/** Words before a quoted name of a database object; any other quoted text is a value. */
const PG_OBJECT_NAME =
  /\b(?:constraint|relation|column|table|index|schema|function|type|sequence|trigger|database|role|operator|extension|view) $/;
const PG_QUOTED = /"[^"\n]*"/g;

/** Masks the values PostgreSQL quotes in a message, keeping the names of objects. */
function maskPgMessage(message: string): string {
  return message.replace(PG_QUOTED, (quoted, offset: number) =>
    PG_OBJECT_NAME.test(message.slice(Math.max(0, offset - 20), offset)) ? quoted : `"${MASK}"`,
  );
}

const DRIZZLE_PARAMS = /\nparams: [^\n]*/g;

/** Removes parameter lists that Drizzle appends to a message or stack. */
export function scrubErrorText(text: string): string {
  return text.replace(DRIZZLE_PARAMS, `\nparams: ${MASK}`);
}

type Bag = Record<string, unknown>;

const isDrizzleQueryError = (error: Bag) =>
  typeof error['query'] === 'string' && Array.isArray(error['params']);

/** node-postgres's DatabaseError: a five-character SQLSTATE plus the server's fields. */
const isPgError = (error: Bag) =>
  typeof error['code'] === 'string' &&
  /^[0-9A-Z]{5}$/.test(error['code']) &&
  ('severity' in error || 'routine' in error);

/** The stack with its first line (the message) replaced. */
function restack(stack: unknown, head: string): string | undefined {
  if (typeof stack !== 'string') return undefined;
  const frames = stack.indexOf('\n    at ');
  return frames === -1 ? head : `${head}${stack.slice(frames)}`;
}

function copyWith(error: Error, changes: Bag): Error {
  const copy = Object.create(Object.getPrototypeOf(error) as object) as Error;
  for (const key of Object.getOwnPropertyNames(error)) {
    (copy as unknown as Bag)[key] = (error as unknown as Bag)[key];
  }
  return Object.assign(copy, changes);
}

/**
 * A copy of `error` that is safe to log or report: no bound parameters, no row or key values, and
 * the same treatment for every error in its `cause` chain. The original is not changed. Anything
 * that is not an Error is returned as it is.
 */
export function scrubError<T>(error: T, depth = 0): T {
  if (!(error instanceof Error) || depth > 5) return error;
  const bag = error as unknown as Bag;
  const cause = 'cause' in error ? scrubError(error.cause, depth + 1) : undefined;

  if (isDrizzleQueryError(bag)) {
    const message = `Failed query: ${String(bag['query'])}`;
    const safe = new Error(message, cause === undefined ? undefined : { cause });
    safe.name = error.name;
    const stack = restack(error.stack, `${error.name}: ${message}`);
    if (stack) safe.stack = stack;
    return Object.assign(safe, {
      query: bag['query'],
      paramCount: (bag['params'] as unknown[]).length,
    }) as T;
  }

  if (isPgError(bag)) {
    const message = maskPgMessage(error.message);
    const safe = new Error(message, cause === undefined ? undefined : { cause });
    safe.name = error.name;
    const stack = restack(error.stack, `${error.name}: ${message}`);
    if (stack) safe.stack = stack;
    const fields = Object.fromEntries(
      PG_FIELDS.filter((key) => bag[key] !== undefined).map((key) => [key, bag[key]]),
    );
    return Object.assign(safe, fields) as T;
  }

  const message = scrubErrorText(error.message);
  const stack = typeof error.stack === 'string' ? scrubErrorText(error.stack) : error.stack;
  if (message === error.message && stack === error.stack && cause === error.cause) return error;
  return copyWith(error, { message, stack, ...(cause === undefined ? {} : { cause }) }) as T;
}
