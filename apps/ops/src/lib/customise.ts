// The Customise console's rules (docs/design/adaptability.md §3, R3-13): definition items in words,
// what the viewer may do with one, a draft's body read from its form, and what changed between two
// revisions. core-api checks everything again. Pure: unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { istToIso } from './dispatch';
import { errorCode } from './messages';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type ItemKind = Json<'/admin/customise/kinds'>['kinds'][number];
export type Item = Json<'/admin/customise/items'>['items'][number];
export type ItemStatus = Item['status'];

/** As core-api takes them (customise/kinds.ts, routes-admin.ts). */
export const KIND_NAME = /^[a-z][a-z0-9_]{1,39}$/;
export const ITEM_KEY = /^[a-z][a-z0-9_.:-]{1,79}$/;
export const ITEM_ID = /^cfi_[0-9A-HJKMNP-TV-Z]{26}$/;
/** A body as JSON, at most this long (core-api's MAX_BODY_BYTES). */
export const MAX_BODY_BYTES = 256 * 1024;
const MAX_NOTE = 500;
/** As core-api takes a citation (0131's CHECK). */
const MAX_CITATION = 500;

export const ITEM_STATUS: Record<
  ItemStatus,
  { label: string; tone: 'warning' | 'success' | 'danger' | 'neutral' }
> = {
  draft: { label: 'Waiting for approval', tone: 'warning' },
  active: { label: 'In force', tone: 'success' },
  superseded: { label: 'Replaced', tone: 'neutral' },
  rejected: { label: 'Rejected', tone: 'danger' },
  withdrawn: { label: 'Withdrawn or retired', tone: 'neutral' },
  disabled: { label: 'Disabled by the release', tone: 'danger' },
};

/**
 * The revision a retire request retires (core-api's `$retire` body: retiring what took two people
 * waits for a second admin, R3-11 ADAPT-1); null for any other item.
 */
export function retiresRevision(item: Pick<Item, 'body'>): number | null {
  const body = item.body;
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return null;
  const revision = (body as { $retire?: { revision?: unknown } }).$retire?.revision;
  return typeof revision === 'number' && Number.isInteger(revision) ? revision : null;
}

/** "Two people decide" when this revision needs a second person (D-ADAPT-3). */
export const itemDecisionText = (item: Pick<Item, 'twoPerson'>) =>
  item.twoPerson ? 'Two people decide' : 'One person decides';

/** §3: drafting a kind needs its permission, and Finance's for statutory kinds. */
export const mayDraft = (
  kind: Pick<ItemKind, 'permission' | 'statutory'>,
  permissions: readonly string[],
) =>
  permissions.includes(kind.permission) &&
  (!kind.statutory || permissions.includes('config:tax:manage'));

export interface ItemMoves {
  activate: boolean;
  reject: boolean;
  withdraw: boolean;
  retire: boolean;
  /** A two-person draft the viewer wrote: someone else activates it (A2). */
  ownDraft: boolean;
}

/** §3, A2: the buttons an item offers this viewer; a kind the release lacks offers none. */
export function itemMoves(
  item: Pick<Item, 'status' | 'twoPerson' | 'createdBy' | 'validFrom'>,
  kind: Pick<ItemKind, 'permission' | 'statutory'> | undefined,
  staff: { userId: string; permissions: readonly string[] },
  now: Date,
): ItemMoves {
  const none = { activate: false, reject: false, withdraw: false, retire: false, ownDraft: false };
  const decides =
    kind !== undefined &&
    mayDraft(kind, staff.permissions) &&
    staff.permissions.includes('config:activate');
  if (item.status === 'draft') {
    const ownDraft = item.twoPerson && item.createdBy === staff.userId;
    return {
      ...none,
      activate: decides && !ownDraft,
      reject: decides,
      withdraw: item.createdBy === staff.userId,
      ownDraft,
    };
  }
  const started = item.validFrom !== null && Date.parse(item.validFrom) <= now.getTime();
  return { ...none, retire: item.status === 'active' && started && decides };
}

export type BodyRead =
  | {
      ok: true;
      body: {
        kind: string;
        key: string;
        body: unknown;
        note?: string;
        validFrom?: string;
        citation?: string;
      };
    }
  | {
      ok: false;
      error: 'item_key' | 'item_body' | 'item_note' | 'item_valid_from' | 'item_citation';
    };

/** What the kinds listing says of a kind's drafts: dated ones start later, statutory ones cite. */
export type DraftShape = Partial<Pick<ItemKind, 'dated' | 'statutory'>>;

const textOf = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === 'string' ? value.trim() : '';
};

/**
 * A draft from the generic form: the key, the body as JSON, an optional note; for a dated kind
 * when it starts (India time, C4), for a statutory kind its citation (A8). core-api checks the
 * start is far enough on.
 */
export function itemDraftFrom(kind: string, form: FormData, shape: DraftShape = {}): BodyRead {
  const key = form.get('key');
  const text = form.get('body');
  const note = form.get('note');
  if (typeof key !== 'string' || !ITEM_KEY.test(key.trim()))
    return { ok: false, error: 'item_key' };
  if (typeof text !== 'string' || text.trim() === '' || text.length > MAX_BODY_BYTES) {
    return { ok: false, error: 'item_body' };
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { ok: false, error: 'item_body' };
  }
  const trimmed = typeof note === 'string' ? note.trim() : '';
  if (trimmed.length > MAX_NOTE) return { ok: false, error: 'item_note' };
  const validFrom = shape.dated ? istToIso(textOf(form, 'validFrom')) : null;
  if (shape.dated && !validFrom) return { ok: false, error: 'item_valid_from' };
  const citation = shape.statutory ? textOf(form, 'citation') : '';
  if (shape.statutory && (citation === '' || citation.length > MAX_CITATION)) {
    return { ok: false, error: 'item_citation' };
  }
  return {
    ok: true,
    body: {
      kind,
      key: key.trim(),
      body,
      ...(trimmed ? { note: trimmed } : {}),
      ...(validFrom ? { validFrom } : {}),
      ...(citation ? { citation } : {}),
    },
  };
}

export interface BodyChange {
  path: string;
  change: 'added' | 'removed' | 'changed';
  before?: string;
  after?: string;
}

const shown = (value: unknown) => JSON.stringify(value) ?? 'null';
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * What changed from one revision's body to the next, field by field (objects by key, lists and
 * values whole), as the history page shows it.
 */
export function bodyDiff(before: unknown, after: unknown, path = ''): BodyChange[] {
  if (isRecord(before) && isRecord(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
    return keys.flatMap((k) => {
      const at = path ? `${path}.${k}` : k;
      if (!(k in before)) return [{ path: at, change: 'added' as const, after: shown(after[k]) }];
      if (!(k in after))
        return [{ path: at, change: 'removed' as const, before: shown(before[k]) }];
      return bodyDiff(before[k], after[k], at);
    });
  }
  return shown(before) === shown(after)
    ? []
    : [{ path: path || '(body)', change: 'changed', before: shown(before), after: shown(after) }];
}

/** The API's refusal as a code for the page; a lifecycle clash reads as the item's. */
export function customiseError(error: unknown): string {
  const code = errorCode(error);
  return code === 'INVALID_TRANSITION' ? 'item_state' : code;
}

/** core-api's 422 `problems`, for the form to list. */
export function problemsOf(error: unknown): string[] {
  const problems = (error as { error?: { details?: { problems?: unknown } } } | undefined)?.error
    ?.details?.problems;
  return Array.isArray(problems)
    ? problems.filter((p): p is string => typeof p === 'string').slice(0, 10)
    : [];
}

/**
 * Where a Customise form returns: a console path under /settings/customise, Approvals, a
 * language's page (its pack drafts, R3-35), or the automations console's pages (R3-29), never
 * elsewhere.
 */
export function customisePath(value: unknown): string {
  return typeof value === 'string' &&
    /^\/settings(\/(customise|automations)(\/[A-Za-z0-9_-][A-Za-z0-9._:-]*)*|\/approvals|\/languages(\/[a-z]{2,3})?)$/.test(
      value,
    )
    ? value
    : '/settings/customise';
}
