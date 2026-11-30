// Grounded assistance on the web (docs/design/grounded-assistance.md §3.1, §3.2; plan TD-20):
// a BOQ row's substitutes as core-api answers them, the AI note with its sources, and the
// approval form read only as core-api takes it. core-api works out every difference and checks
// every note; these only choose message keys and read forms. Pure: unit-tested. It imports no
// message file but its own, since client components read it.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import type { tradeAssist } from '../../i18n/messages/trade-assist';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type SubstitutesView = Ok<'/v1/boqs/{id}/rows/{rowNo}/substitutes'>;
export type SubstituteView = SubstitutesView['substitutes'][number];
export type DifferenceView = SubstituteView['differences'][number];

type Key = keyof (typeof tradeAssist)['en'];

const ID = '[0-9A-HJKMNP-TV-Z]{26}';
export const BOQ_ID = new RegExp(`^boq_${ID}$`);
export const RFQ_ID = new RegExp(`^rfq_${ID}$`);
const VARIANT_ID = new RegExp(`^var_${ID}$`);
const CALL_ID = new RegExp(`^aic_${ID}$`);
const ORG_ID = new RegExp(`^org_${ID}$`);
/** As core-api bounds a BOQ's rows. */
export const MAX_ROW_NO = 1_000;
const MAX_ACKNOWLEDGED = 100;

export const rowNoOf = (value: string | undefined): number | null => {
  const n = Number(value);
  return /^\d{1,4}$/.test(value ?? '') && n >= 1 && n <= MAX_ROW_NO ? n : null;
};

/** A row's substitutes page; `orgId` for a business's BOQ, made the session's there (B11). */
export const substitutesHref = (boqId: string, rowNo: number, orgId?: string | null) =>
  `/account/boqs/${boqId}/rows/${rowNo}/substitutes${
    orgId ? `?${new URLSearchParams({ for: orgId }).toString()}` : ''
  }`;

/** A note's source as the reader sees it. */
export interface NoteSource {
  kind: string;
  id: string | null;
  label: string;
  at: string | null;
}
export interface NotePoint {
  text: string;
  cites: { key: string; text: string; source: NoteSource }[];
}
/** What core-api answers for a note: its points, or why there is none (A7). */
export type NoteAnswer =
  { draft: { points: NotePoint[] }; meta: { callId: string } } | { draft: null; reason: string };
/** What asking answered: undefined until asked, `unavailable` when the request itself failed. */
export type NoteState = NoteAnswer | 'unavailable' | undefined;

/** The note as core-api sent it, or `unavailable` for anything else (never trusted as shaped). */
export function readNote(data: unknown): NoteAnswer | 'unavailable' {
  const answer = data as Partial<{ draft: unknown; reason: unknown; meta: { callId?: unknown } }>;
  if (!answer || typeof answer !== 'object') return 'unavailable';
  if (answer.draft === null) {
    return typeof answer.reason === 'string'
      ? { draft: null, reason: answer.reason }
      : 'unavailable';
  }
  const points = (answer.draft as { points?: unknown } | undefined)?.points;
  if (!Array.isArray(points) || typeof answer.meta?.callId !== 'string') return 'unavailable';
  return { draft: { points: points as NotePoint[] }, meta: { callId: answer.meta.callId } };
}

const REASON_KEYS: Record<string, Key> = {
  disabled: 'reasonDisabled',
  quota: 'reasonQuota',
  ungrounded: 'reasonUngrounded',
  nothing_to_explain: 'reasonNothing',
};
/** Why there is no note, in the reader's words; anything else reads as "not just now". */
export const noteReasonKey = (state: NoteState): Key | null => {
  if (state === undefined) return null;
  if (state === 'unavailable') return 'reasonFailed';
  if (state.draft !== null) return null;
  return REASON_KEYS[state.reason] ?? 'reasonFailed';
};
/** The call a shown note came from, kept with an approval made after it (A9). */
export const noteCallId = (state: NoteState): string | null =>
  state !== undefined && state !== 'unavailable' && state.draft !== null ? state.meta.callId : null;

/** The words for a difference's kind; an attribute's or a pack's own label is the catalogue's. */
export const KIND_KEYS: Partial<Record<DifferenceView['kind'], Key>> = {
  brand: 'kindBrand',
  unit: 'kindUnit',
  price: 'kindPrice',
  delivery: 'kindDelivery',
  spec_approval: 'kindSpec',
};

export const SUBSTITUTION_ERROR_KEYS: Record<string, Key> = {
  DIFFERENCES_CHANGED: 'errDifferences',
  NOT_A_SUBSTITUTE: 'errNotSubstitute',
  SPEC_APPROVED: 'errSpec',
  SUBSTITUTIONS_OFF: 'errOff',
  BOQ_CHANGED: 'errChanged',
  ROW_NOT_MATCHED: 'errNotMatched',
};
export const substitutionErrorKey = (code: string | undefined): Key | null =>
  code === undefined ? null : (SUBSTITUTION_ERROR_KEYS[code] ?? 'errGeneric');

export interface ApprovalForm {
  boqId: string;
  rowNo: number;
  orgId: string | null;
  body: { variantId: string; acknowledged: string[]; aiCallId?: string };
}

/** The approval form as core-api takes it; null for anything malformed. */
export function readApproval(form: FormData): ApprovalForm | null {
  const boqId = String(form.get('boqId') ?? '');
  const rowNo = rowNoOf(String(form.get('rowNo') ?? ''));
  const variantId = String(form.get('variantId') ?? '');
  const orgId = String(form.get('orgId') ?? '');
  const callId = String(form.get('aiCallId') ?? '');
  const acknowledged = form.getAll('acknowledged').map(String);
  if (!BOQ_ID.test(boqId) || rowNo === null || !VARIANT_ID.test(variantId)) return null;
  if (orgId && !ORG_ID.test(orgId)) return null;
  if (acknowledged.length > MAX_ACKNOWLEDGED || acknowledged.some((k) => k.length > 80)) {
    return null;
  }
  return {
    boqId,
    rowNo,
    orgId: orgId || null,
    body: {
      variantId,
      acknowledged: [...new Set(acknowledged)],
      ...(CALL_ID.test(callId) ? { aiCallId: callId } : {}),
    },
  };
}
