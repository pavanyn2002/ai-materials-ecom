// Ops' screens for FG-13 (docs/design/buyer-extras.md §6): sellers' brand letters to check,
// buyers' requests for missing products, and duplicate products to merge. The forms' readers and
// the words for statuses, problems and a merge's outcome. Pure: unit-tested; core-api checks
// everything again.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import type { Tone } from '@brand/ui';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P]['get'] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
export const LETTER_ID = new RegExp(`^blt_${ULID}$`);
export const REQUEST_ID = new RegExp(`^mpq_${ULID}$`);
const PRODUCT = new RegExp(`^prd_${ULID}$`);

// ── Brand letters (DL8–DL10) ──────────────────────────────────────────────────────────────

export type OpsLetter = Ok<'/admin/network/brand-letters'>['letters'][number];
export type LetterStatus = OpsLetter['letter']['status'];
export type LetterDecision = 'verify' | 'reject' | 'revoke';

export const LETTER_STATUS: Record<LetterStatus, { label: string; tone: Tone }> = {
  pending: { label: 'To check', tone: 'warning' },
  verified: { label: 'Verified', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'danger' },
  revoked: { label: 'Revoked', tone: 'danger' },
  withdrawn: { label: 'Withdrawn by the seller', tone: 'neutral' },
};

/** The queue's filter, pending first. */
export const LETTER_VIEWS: readonly { key: LetterStatus; label: string }[] = [
  { key: 'pending', label: 'To check' },
  { key: 'verified', label: 'Verified' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'revoked', label: 'Revoked' },
  { key: 'withdrawn', label: 'Withdrawn' },
];

export const isLetterStatus = (value: string): value is LetterStatus =>
  LETTER_VIEWS.some((v) => v.key === value);

/** What Ops may do with a letter in this state (DL9). */
export function letterDecisions(
  status: LetterStatus,
): { decision: LetterDecision; label: string }[] {
  if (status === 'pending') {
    return [
      { decision: 'verify', label: 'Verify' },
      { decision: 'reject', label: 'Reject' },
    ];
  }
  return status === 'verified' ? [{ decision: 'revoke', label: 'Revoke' }] : [];
}

export const LETTER_ROLE: Record<OpsLetter['letter']['role'], string> = {
  distributor: 'Distributor',
  dealer: 'Dealer',
};

export type LetterDecisionRead =
  | { ok: true; letterId: string; decision: LetterDecision; note: string }
  | { ok: false; error: string };

/** The decision form: a letter, one of the three decisions and a note of 3 to 500 characters. */
export function letterDecisionFrom(form: FormData): LetterDecisionRead {
  const letterId = String(form.get('letterId') ?? '');
  const decision = String(form.get('decision') ?? '');
  if (!LETTER_ID.test(letterId) || !['verify', 'reject', 'revoke'].includes(decision)) {
    return { ok: false, error: 'form' };
  }
  const note = String(form.get('note') ?? '').trim();
  if (note.length < 3 || note.length > 500) return { ok: false, error: 'letter_note' };
  return { ok: true, letterId, decision: decision as LetterDecision, note };
}

// ── Missing-product requests (DL11) ───────────────────────────────────────────────────────

export type OpsProductRequest = Ok<'/admin/catalogue/product-requests'>['requests'][number];
export type RequestStatus = OpsProductRequest['status'];

export const REQUEST_STATUS: Record<RequestStatus, { label: string; tone: Tone }> = {
  open: { label: 'Waiting', tone: 'warning' },
  added: { label: 'Added', tone: 'success' },
  declined: { label: 'Declined', tone: 'neutral' },
};

export const REQUEST_VIEWS: readonly { key: RequestStatus; label: string }[] = [
  { key: 'open', label: 'Waiting' },
  { key: 'added', label: 'Added' },
  { key: 'declined', label: 'Declined' },
];

export const isRequestStatus = (value: string): value is RequestStatus =>
  REQUEST_VIEWS.some((v) => v.key === value);

export type RequestDecisionRead =
  | {
      ok: true;
      requestId: string;
      body: { decision: 'added'; productId: string } | { decision: 'declined'; note: string };
    }
  | { ok: false; error: string };

/**
 * The answer form: added names the product (its id, or its Ops page's address), declined says why
 * in 3 to 500 characters.
 */
export function requestDecisionFrom(form: FormData): RequestDecisionRead {
  const requestId = String(form.get('requestId') ?? '');
  const decision = String(form.get('decision') ?? '');
  if (!REQUEST_ID.test(requestId)) return { ok: false, error: 'form' };
  if (decision === 'added') {
    const productId = productIdFrom(String(form.get('productId') ?? ''));
    if (!productId) return { ok: false, error: 'request_product' };
    return { ok: true, requestId, body: { decision: 'added', productId } };
  }
  if (decision === 'declined') {
    const note = String(form.get('note') ?? '').trim();
    if (note.length < 3 || note.length > 500) return { ok: false, error: 'request_note' };
    return { ok: true, requestId, body: { decision: 'declined', note } };
  }
  return { ok: false, error: 'form' };
}

/** A product's id as typed, or taken from its Ops page's address; null for anything else. */
export function productIdFrom(text: string): string | null {
  const match = /prd_[0-9A-HJKMNP-TV-Z]{26}/.exec(text.trim());
  return match && PRODUCT.test(match[0]) ? match[0] : null;
}

// ── Duplicates and merges (DL12–DL14) ─────────────────────────────────────────────────────

export type DuplicateGroup = Ok<'/admin/catalogue/duplicates'>['groups'][number];

export const MERGE_PROBLEM: Record<string, string> = {
  same_product: 'A product cannot be merged into itself.',
  other_category: 'Only products in the same category can be merged; move one first.',
  already_merged: 'One of these was already merged into another product.',
  kept_archived: 'The product kept is archived; keep a live one.',
};

/** The code to show for a refused merge: `MERGE_INVALID` by its problem, else its own code. */
export function mergeErrorCode(error: unknown): string {
  const body = error as { error?: { code?: unknown; details?: { problem?: unknown } } } | undefined;
  const code = body?.error?.code;
  const problem = body?.error?.details?.problem;
  if (code === 'MERGE_INVALID' && typeof problem === 'string' && problem in MERGE_PROBLEM) {
    return `merge_${problem}`;
  }
  return typeof code === 'string' && /^[A-Z_]{2,40}$/.test(code) ? code : 'failed';
}

export interface MergeOutcome {
  moved: number;
  discontinued: number;
  offersMoved: number;
  offersLeft: number;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** A merge's outcome in words, for the notice. */
export function mergeOutcomeText(o: MergeOutcome): string {
  const parts = [
    `Merged: ${count(o.moved, 'variant', 'variants')} moved`,
    o.discontinued > 0
      ? `${count(o.discontinued, 'duplicate variant', 'duplicate variants')} discontinued`
      : null,
    o.offersMoved > 0
      ? `${count(o.offersMoved, 'offer', 'offers')} moved to the kept variants`
      : null,
    o.offersLeft > 0
      ? `${count(o.offersLeft, 'offer', 'offers')} left off sale (the seller already offers the kept variant there, or stock is held): tell the seller`
      : null,
  ].filter(Boolean);
  return `${parts.join('; ')}. The old page now redirects.`;
}

/** The merge's outcome carried in the URL back to the page: four counts. */
export const outcomeQuery = (o: MergeOutcome) =>
  [o.moved, o.discontinued, o.offersMoved, o.offersLeft].join('.');

/** The outcome read back from the URL; undefined when it is not four counts. */
export function outcomeFrom(text: string | undefined): MergeOutcome | undefined {
  const match = /^(\d{1,4})\.(\d{1,4})\.(\d{1,5})\.(\d{1,5})$/.exec(text ?? '');
  if (!match) return undefined;
  const [moved, discontinued, offersMoved, offersLeft] = match.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
  ];
  return { moved, discontinued, offersMoved, offersLeft };
}
