// Bulk actions (ops-operations.md §4.5, O3): the single-item route once per item, one at a time;
// one failing does not stop or undo the others, and the result names each failure. The result
// travels in the URL as counts, ids and error codes, never text. Pure: unit-tested.

export const BULK_KINDS = {
  confirm: 'confirmed',
  publish: 'published',
} as const;

export type BulkKind = keyof typeof BULK_KINDS;

export interface BulkFailure {
  id: string;
  code: string;
}

export interface BulkResult {
  kind: BulkKind;
  done: number;
  failed: BulkFailure[];
  /** Failures beyond those named (the URL names at most MAX_NAMED). */
  more: number;
}

/** Enough to act on, few enough for a URL. */
export const MAX_NAMED = 20;
const ID = /^[a-z]{3}_[0-9A-HJKMNP-TV-Z]{26}$/;
const CODE = /^[A-Za-z_]{2,40}$/;

/** The most items one bulk action takes: a queue view holds at most 200 rows. */
export const MAX_ITEMS = 200;

/** The selected values from a form, each matching `pattern`, without repeats; null if any is not. */
export function selectedValues(values: readonly unknown[], pattern: RegExp): string[] | null {
  const unique = [...new Set(values.map((v) => (typeof v === 'string' ? v.trim() : '')))];
  if (unique.length === 0 || unique.length > MAX_ITEMS) return null;
  return unique.every((v) => pattern.test(v)) ? unique : null;
}

/**
 * Runs `act` on each item in turn. `act` returns null when done, or an error code; a throw counts
 * as `failed` for that item and the rest still run.
 */
export async function runEach(
  kind: BulkKind,
  ids: readonly string[],
  act: (id: string) => Promise<string | null>,
): Promise<BulkResult> {
  let done = 0;
  const failed: BulkFailure[] = [];
  for (const id of ids) {
    const code = await act(id).catch(() => 'failed');
    if (code === null) done += 1;
    else failed.push({ id, code });
  }
  return {
    kind,
    done,
    failed: failed.slice(0, MAX_NAMED),
    more: Math.max(0, failed.length - MAX_NAMED),
  };
}

/** The query values to redirect with. */
export function bulkQuery(result: BulkResult): Record<string, string | undefined> {
  return {
    bulk: result.kind,
    done: String(result.done),
    failed: result.failed.map((f) => `${f.id}:${f.code}`).join(',') || undefined,
    more: result.more > 0 ? String(result.more) : undefined,
  };
}

/** The result from the page's query, or undefined when absent or not ours. */
export function readBulk(query: {
  bulk?: string | undefined;
  done?: string | undefined;
  failed?: string | undefined;
  more?: string | undefined;
}): BulkResult | undefined {
  const { bulk, done } = query;
  if (!bulk || !Object.hasOwn(BULK_KINDS, bulk) || !done || !/^\d{1,4}$/.test(done)) return;
  const failed: BulkFailure[] = [];
  for (const pair of (query.failed ?? '').split(',').filter(Boolean).slice(0, MAX_NAMED)) {
    const [id = '', code = ''] = pair.split(':');
    if (!ID.test(id) || !CODE.test(code)) return;
    failed.push({ id, code });
  }
  const more = query.more && /^\d{1,4}$/.test(query.more) ? Number(query.more) : 0;
  return { kind: bulk as BulkKind, done: Number(done), failed, more };
}

/** Why an item failed, in a few words. */
const REASONS: Record<string, string> = {
  not_paid: 'no longer waiting for confirmation',
  no_vendor: 'no proposed vendor',
  review_state: 'no longer pending',
  review_forbidden: 'not allowed',
  REVIEW_CHANGED: 'changed by the customer',
  JOB_INVALID_STATE: 'no longer waiting for confirmation',
  NOT_FOUND: 'not found',
  FORBIDDEN: 'not allowed',
  failed: 'did not go through',
};

export const bulkReason = (code: string) => REASONS[code] ?? code.toLowerCase().replace(/_/g, ' ');

/** "3 confirmed, 1 failed: qjb_… (vendor declined)." */
export function bulkText(result: BulkResult): string {
  const total = result.failed.length + result.more;
  const head = `${result.done} ${BULK_KINDS[result.kind]}`;
  if (total === 0) return `${head}.`;
  const named = result.failed.map((f) => `${f.id} (${bulkReason(f.code)})`).join('; ');
  const rest = result.more > 0 ? `; and ${result.more} more` : '';
  return `${head}, ${total} failed: ${named}${rest}.`;
}
