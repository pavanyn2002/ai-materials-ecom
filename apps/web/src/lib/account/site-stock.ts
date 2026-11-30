// A business's site stock on the web (docs/design/site-inventory.md §6; TD-26): the links that carry
// the business, what a member's role lets them do, a keeper's form read into core-api's body (all
// checked again there), a transfer's forms, the custodians' form, and the drafts a keeper could
// not send: kept on the device with their key per member and business, shown as not synced, sent
// again until core-api answers, dropped when it took them, kept with its reason when it refused
// them. Pure: unit-tested.
import { ORG_ID } from './boq-owners';

export const SITE_ID = /^pcx_[0-9A-HJKMNP-TV-Z]{26}$/;
export const BALANCE_ID = /^ssb_[0-9A-HJKMNP-TV-Z]{26}$/;
export const MOVEMENT_ID = /^ssm_[0-9A-HJKMNP-TV-Z]{26}$/;
export const TRANSFER_ID = /^sst_[0-9A-HJKMNP-TV-Z]{26}$/;
const USER_ID = /^usr_[0-9A-HJKMNP-TV-Z]{26}$/;
const KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** core-api's bounds (site-stock-rules.ts). */
export const MAX_QUANTITY = 10_000_000;
export const MAX_CREW = 80;
export const MAX_NOTE = 500;
export const MIN_REASON = 3;
/** Most drafts kept on a device for one member and business. */
export const MAX_DRAFTS = 100;

export const KEEP_KINDS = ['issue', 'consumption', 'crew_return', 'waste', 'count'] as const;
export type KeepKind = (typeof KEEP_KINDS)[number];
export const WASTE_REASONS = ['breakage', 'offcut', 'spoiled', 'theft', 'other'] as const;
export type WasteReason = (typeof WASTE_REASONS)[number];

const forOrg = (orgId: string) => new URLSearchParams({ for: orgId }).toString();
/** The business's sites' stock, and one site's. */
export const stockHref = (orgId: string) => `/account/purchases/stock?${forOrg(orgId)}`;
export const siteStockHref = (orgId: string, contextId: string) =>
  `/account/purchases/stock/${contextId}?${forOrg(orgId)}`;

/** S11: business roles that keep stock (Identity's); owners also name custodians. */
const KEEPING_ROLES = new Set(['owner', 'custodian']);
export const mayKeepStock = (role: string) => KEEPING_ROLES.has(role);

/** A keeper's movement as core-api takes it (S5 to S7, S9). */
export interface KeepBody {
  kind: KeepKind;
  balanceId: string;
  quantity?: number;
  counted?: number;
  /** S7, review 2: what the store showed when it was counted. */
  expected?: number;
  issueId?: string;
  crew?: string;
  workPackage?: string;
  reason?: WasteReason;
  note?: string;
  occurredAt: string;
}

/** A movement drafted on the device: its key, where it goes, and how its sending went. */
export interface StockDraft {
  key: string;
  orgId: string;
  contextId: string;
  body: KeepBody;
  /** When it was drafted (ISO). */
  at: string;
  /** Why core-api refused it (an error code); null while it waits to be sent. */
  refused: string | null;
}

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
const text = (v: FormDataEntryValue | null | undefined) => (typeof v === 'string' ? v.trim() : '');
const whole = (v: string, min: number): number | null => {
  if (!/^\d{1,8}$/.test(v)) return null;
  const n = Number(v);
  return n >= min && n <= MAX_QUANTITY ? n : null;
};
const oneOf = <T extends string>(values: readonly T[], v: string): T | null =>
  (values as readonly string[]).includes(v) ? (v as T) : null;

/**
 * A keeper's form read into core-api's body: the kind, the stock line, a whole quantity (or the
 * count), the issue a use, return or waste settles, the crew and work package of an issue, a
 * waste's reason, a note; and when it happened (now, unless the form says).
 */
export function parseKeep(form: FormData, now: Date): Parsed<KeepBody> {
  const kind = oneOf(KEEP_KINDS, text(form.get('kind')));
  const balanceId = text(form.get('balanceId'));
  if (!kind || !BALANCE_ID.test(balanceId)) return { ok: false, error: 'form' };
  const note = text(form.get('note'));
  if (note.length > MAX_NOTE) return { ok: false, error: 'stock_note' };
  const body: KeepBody = { kind, balanceId, occurredAt: now.toISOString() };
  if (note) body.note = note;
  if (kind === 'count') {
    const counted = whole(text(form.get('counted')), 0);
    if (counted === null) return { ok: false, error: 'stock_quantity' };
    const expected = whole(text(form.get('expected')), 0);
    if (expected === null) return { ok: false, error: 'form' };
    if (note.length < MIN_REASON) return { ok: false, error: 'stock_reason' };
    return { ok: true, value: { ...body, counted, expected } };
  }
  const quantity = whole(text(form.get('quantity')), 1);
  if (quantity === null) return { ok: false, error: 'stock_quantity' };
  body.quantity = quantity;
  const issueId = text(form.get('issueId'));
  if (issueId) {
    if (!MOVEMENT_ID.test(issueId) || kind === 'issue') return { ok: false, error: 'form' };
    body.issueId = issueId;
  }
  if (kind === 'issue') {
    const crew = text(form.get('crew'));
    const workPackage = text(form.get('workPackage'));
    if (crew.length < 1 || crew.length > MAX_CREW || workPackage.length > MAX_CREW) {
      return { ok: false, error: 'stock_crew' };
    }
    body.crew = crew;
    if (workPackage) body.workPackage = workPackage;
  }
  if (kind === 'crew_return' && !body.issueId) return { ok: false, error: 'form' };
  if (kind === 'waste') {
    const reason = oneOf(WASTE_REASONS, text(form.get('reason')));
    if (!reason) return { ok: false, error: 'stock_reason' };
    if (reason === 'other' && note.length < MIN_REASON) return { ok: false, error: 'stock_reason' };
    body.reason = reason;
  }
  return { ok: true, value: body };
}

/** S10: a transfer as core-api takes it. */
export interface TransferBody {
  toContextId: string;
  lines: { balanceId: string; quantity: number }[];
  note?: string;
}

/** S10: the transfer form: the destination and each line's quantity (`qty:<balance id>`). */
export function parseTransfer(form: FormData): Parsed<TransferBody> {
  const toContextId = text(form.get('toContextId'));
  if (!SITE_ID.test(toContextId)) return { ok: false, error: 'stock_site' };
  const lines: { balanceId: string; quantity: number }[] = [];
  for (const [name, value] of form.entries()) {
    if (!name.startsWith('qty:')) continue;
    const balanceId = name.slice(4);
    const raw = text(value);
    if (!raw) continue;
    const quantity = whole(raw, 0);
    if (!BALANCE_ID.test(balanceId) || quantity === null)
      return { ok: false, error: 'stock_quantity' };
    if (quantity > 0) lines.push({ balanceId, quantity });
  }
  if (lines.length === 0) return { ok: false, error: 'stock_quantity' };
  const note = text(form.get('note'));
  if (note.length > MAX_NOTE) return { ok: false, error: 'stock_note' };
  return { ok: true, value: { toContextId, lines, ...(note ? { note } : {}) } };
}

/** S10: what arrived of each line sent (`received:<index>`, in order), and why less did. */
export function parseTransferReceipt(
  form: FormData,
  lines: number,
): Parsed<{ received: number[]; note?: string }> {
  const received: number[] = [];
  for (let i = 0; i < lines; i++) {
    const n = whole(text(form.get(`received:${i}`)), 0);
    if (n === null) return { ok: false, error: 'stock_quantity' };
    received.push(n);
  }
  const note = text(form.get('note'));
  if (note.length > MAX_NOTE) return { ok: false, error: 'stock_note' };
  return { ok: true, value: { received, ...(note ? { note } : {}) } };
}

/** S11: the members an owner ticked (`userId` repeated). */
export function parseCustodians(form: FormData): string[] | null {
  const ids = form.getAll('userId').map(text);
  return ids.every((id) => USER_ID.test(id)) ? [...new Set(ids)] : null;
}

/** The form carrying the business and the site, as every site action does. */
export function parseSiteStep(form: FormData): { orgId: string; contextId: string } | null {
  const orgId = text(form.get('orgId'));
  const contextId = text(form.get('contextId'));
  return ORG_ID.test(orgId) && SITE_ID.test(contextId) ? { orgId, contextId } : null;
}

// ---- Drafts kept on the device (S9) ----

/** Where a member's drafts for a business live on the device. */
export const draftsKey = (userId: string, orgId: string) => `site.stock-drafts.${userId}.${orgId}`;

/** A draft read back from the device; anything else is dropped. */
export function asDraft(value: unknown): StockDraft | null {
  const d = value as Partial<StockDraft> | null;
  if (!d || typeof d !== 'object') return null;
  if (typeof d.key !== 'string' || !KEY.test(d.key)) return null;
  if (typeof d.orgId !== 'string' || !ORG_ID.test(d.orgId)) return null;
  if (typeof d.contextId !== 'string' || !SITE_ID.test(d.contextId)) return null;
  const b = d.body as Partial<KeepBody> | undefined;
  if (!b || !oneOf(KEEP_KINDS, String(b.kind)) || !BALANCE_ID.test(String(b.balanceId)))
    return null;
  if (typeof b.occurredAt !== 'string' || Number.isNaN(Date.parse(b.occurredAt))) return null;
  return {
    key: d.key,
    orgId: d.orgId,
    contextId: d.contextId,
    body: b as KeepBody,
    at: typeof d.at === 'string' ? d.at : b.occurredAt,
    refused: typeof d.refused === 'string' ? d.refused : null,
  };
}

/** The drafts stored as text (local storage's), oldest first; damaged ones dropped. */
export function readDrafts(stored: string | null): StockDraft[] {
  if (!stored) return [];
  try {
    const list = JSON.parse(stored) as unknown;
    if (!Array.isArray(list)) return [];
    return list
      .map(asDraft)
      .filter((d): d is StockDraft => d !== null)
      .slice(-MAX_DRAFTS);
  } catch {
    return [];
  }
}

/** A new draft added at the end (a key once), keeping the latest MAX_DRAFTS. */
export const withDraft = (drafts: readonly StockDraft[], draft: StockDraft): StockDraft[] =>
  [...drafts.filter((d) => d.key !== draft.key), draft].slice(-MAX_DRAFTS);

/** How sending a draft went: core-api took it, refused it (its code), or could not be reached. */
interface Taken {
  ok: true;
}
interface Refused {
  ok: false;
  error: string;
}
interface Unanswered {
  ok: false;
  offline: true;
}
export type DraftAnswer = Taken | Refused | Unanswered;

/** A refusal worth sending again later (core-api or the network busy), not one to fix. */
const PASSING = new Set(['RATE_LIMITED', 'GENERIC', 'INTERNAL', 'INTERNAL_ERROR']);
export const retryable = (code: string) => PASSING.has(code) || code.endsWith('_UNAVAILABLE');

/**
 * The drafts after one was sent: gone when core-api took it (or had it already, a replay); kept
 * with its reason when refused; kept as it was, still unsynced, when nothing answered or the
 * server could not take it for a passing reason.
 */
export function afterSending(
  drafts: readonly StockDraft[],
  key: string,
  answer: DraftAnswer,
): StockDraft[] {
  if (answer.ok) return drafts.filter((d) => d.key !== key);
  // Review 3: nothing answered, or the server was busy or failing: still unsynced, sent again.
  if ('offline' in answer || retryable(answer.error)) return [...drafts];
  return drafts.map((d) => (d.key === key ? { ...d, refused: answer.error } : d));
}

/** The drafts still to send for a site: those not refused, oldest first. */
export const unsent = (drafts: readonly StockDraft[], contextId: string) =>
  drafts.filter((d) => d.contextId === contextId && d.refused === null);
