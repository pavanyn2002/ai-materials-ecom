// Voice order drafts and support answers on the web (docs/design/voice-support.md §2, §3;
// plan TD-25): what core-api answers, read without trusting its shape; the words for each
// reason, flag and check; a drafted line's form read only as core-api takes it; and where an
// answer's citations link. core-api holds every draft to what was said, works out every second
// check and reads only the caller's own orders; these only choose message keys and read forms.
// Pure: unit-tested. It imports no message file but its own, since client components read it.
import type { tradeVoice } from '../../i18n/messages/trade-voice';

type Key = keyof (typeof tradeVoice)['en'];

const ID = '[0-9A-HJKMNP-TV-Z]{26}';
const VARIANT_ID = new RegExp(`^var_${ID}$`);
const CALL_ID = new RegExp(`^aic_${ID}$`);
const ORDER_ID = new RegExp(`^mto_${ID}$`);
const CHECKOUT_ID = new RegExp(`^chk_${ID}$`);

export const MIN_TEXT = 2;
/** As core-api bounds a transcript and a question at most; the setting in force may be less. */
export const MAX_TEXT = 4_000;
export const MAX_WORDS = 120;
export const MAX_QUANTITY = 10_000_000;
/**
 * The audio the page sends at most, whatever core-api allows: a server action carries 1 MB, and
 * base64 writes three bytes as four characters.
 */
export const WEB_AUDIO_KB = 700;
/** The longest recording, in seconds: it stops by itself. */
export const MAX_SECONDS = 45;
export const AUDIO_TYPES = [
  'audio/webm',
  'audio/mp4',
  'audio/mpeg',
  'audio/ogg',
  'audio/wav',
] as const;
export type AudioType = (typeof AUDIO_TYPES)[number];
export type VoiceSource = 'audio' | 'typed';
/** The units core-api hears (voice-rules.ts). */
export const VOICE_UNITS = [
  'bag',
  'box',
  'piece',
  'kg',
  'tonne',
  'litre',
  'metre',
  'sqft',
  'sqm',
  'roll',
  'bundle',
  'packet',
  'sheet',
  'set',
] as const;
export type VoiceUnit = (typeof VOICE_UNITS)[number];
export const unitOf = (value: unknown): VoiceUnit | null =>
  VOICE_UNITS.find((unit) => unit === value) ?? null;

/** A recording's type as core-api names it (`audio/webm;codecs=opus` is `audio/webm`). */
export const audioTypeOf = (mime: string): AudioType | null => {
  const base = mime.split(';')[0]!.trim().toLowerCase();
  return AUDIO_TYPES.find((type) => type === base) ?? null;
};

/** Bytes as base64, a stretch at a time (a long recording does not fit one call's arguments). */
export function base64Of(bytes: Uint8Array): string {
  const STRETCH = 0x8000;
  let binary = '';
  for (let at = 0; at < bytes.length; at += STRETCH) {
    binary += String.fromCharCode(...bytes.subarray(at, at + STRETCH));
  }
  return btoa(binary);
}
export const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** What asking for a transcript answered: undefined until asked. */
export type TranscriptState = { text: string } | { text: null; reason: string } | undefined;

export function readTranscript(data: unknown): NonNullable<TranscriptState> {
  const transcript = (data as { transcript?: { text?: unknown } | null } | undefined)?.transcript;
  if (typeof transcript?.text === 'string' && transcript.text.trim()) {
    return { text: transcript.text };
  }
  const reason = (data as { reason?: unknown } | undefined)?.reason;
  return { text: null, reason: typeof reason === 'string' ? reason : 'failed' };
}

const TRANSCRIPT_KEYS: Record<string, Key> = {
  not_evaluated: 'reasonNotEvaluated',
  disabled: 'reasonDisabled',
  empty: 'heardNothing',
  too_long: 'tooLong',
  mic: 'micDenied',
};
/** Why there is no transcript, in the reader's words. */
export const transcriptReasonKey = (reason: string): Key =>
  TRANSCRIPT_KEYS[reason] ?? 'heardUnavailable';

export interface VoiceCandidate {
  variantId: string;
  title: string;
  brand: string;
  sku: string;
  productSlug: string;
  offer: { pricePaise: string; unit: string } | null;
  unitDiffers: boolean;
}
export interface VoiceLine {
  lineNo: number;
  words: string;
  quantity: number | null;
  unit: string | null;
  flags: string[];
  soundsLike: number | null;
  candidates: VoiceCandidate[];
}
export interface VoiceDraft {
  lines: VoiceLine[];
  intents: string[];
  dropped: number;
}
export type DraftAnswer = { draft: VoiceDraft; callId: string } | { draft: null; reason: string };
/** What asking for a draft answered: undefined until asked. */
export type DraftState = DraftAnswer | undefined;

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const count = (value: unknown) =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : null;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? (value as unknown[]) : []);
const strings = (value: unknown): string[] =>
  list(value).filter((item): item is string => typeof item === 'string');

function readCandidate(value: unknown): VoiceCandidate | null {
  const c = value as Partial<Record<keyof VoiceCandidate, unknown>> | null;
  if (!c || typeof c !== 'object' || !VARIANT_ID.test(text(c.variantId))) return null;
  const offer = c.offer as { pricePaise?: unknown; unit?: unknown } | null | undefined;
  return {
    variantId: text(c.variantId),
    title: text(c.title),
    brand: text(c.brand),
    sku: text(c.sku),
    productSlug: text(c.productSlug),
    offer:
      offer && /^\d{1,15}$/.test(text(offer.pricePaise))
        ? { pricePaise: text(offer.pricePaise), unit: text(offer.unit) }
        : null,
    unitDiffers: c.unitDiffers === true,
  };
}

/** A drafted line as core-api sent it; null for anything else (never trusted as shaped). */
export function readLine(value: unknown): VoiceLine | null {
  const line = value as Partial<Record<keyof VoiceLine, unknown>> | null;
  if (!line || typeof line !== 'object' || !text(line.words)) return null;
  return {
    lineNo: count(line.lineNo) ?? 1,
    words: text(line.words),
    quantity: count(line.quantity),
    unit: text(line.unit) || null,
    flags: strings(line.flags),
    soundsLike: count(line.soundsLike),
    candidates: list(line.candidates).flatMap((c) => readCandidate(c) ?? []),
  };
}

/** The draft as core-api sent it, or the reason there is none. */
export function readDraft(data: unknown): DraftAnswer {
  const answer = data as
    | {
        draft?: Partial<Record<keyof VoiceDraft, unknown>> | null;
        reason?: unknown;
        meta?: { callId?: unknown };
      }
    | undefined;
  const callId = text(answer?.meta?.callId);
  if (!answer?.draft || !Array.isArray(answer.draft.lines) || !CALL_ID.test(callId)) {
    return { draft: null, reason: text(answer?.reason) || 'failed' };
  }
  return {
    draft: {
      lines: list(answer.draft.lines).flatMap((line) => readLine(line) ?? []),
      intents: strings(answer.draft.intents),
      dropped: count(answer.draft.dropped) ?? 0,
    },
    callId,
  };
}

const DRAFT_KEYS: Record<string, Key> = {
  text: 'reasonText',
  not_evaluated: 'reasonNotEvaluated',
  disabled: 'reasonDisabled',
  quota: 'reasonQuota',
  nothing_heard: 'reasonNothing',
};
/** Why there is no draft; anything else reads as "not just now". */
export const draftReasonKey = (reason: string): Key => DRAFT_KEYS[reason] ?? 'reasonFailed';

/** A line's flags that are said in fixed words (a sound-alike names its two figures). */
export const FLAG_KEYS: Record<string, Key> = {
  quantity_not_heard: 'flagNotHeard',
  quantity_large: 'flagLarge',
  quantity_unclear: 'flagUnclear',
  no_match: 'flagNoMatch',
};
/** What the person is asked to check again before a line is added (V6). */
export const CHECK_KEYS: Record<string, Key> = {
  quantity_large: 'checkLarge',
  quantity_sounds_alike: 'checkSoundsAlike',
  quantity_unclear: 'checkUnclear',
  unit_differs: 'checkUnit',
};
/** The flags after which the tick is shown before the server asks for it. */
const TICKED_FLAGS = new Set(['quantity_large', 'quantity_sounds_alike', 'quantity_unclear']);
export const needsTick = (line: VoiceLine, asked: readonly string[]): boolean =>
  asked.length > 0 ||
  line.flags.some((flag) => TICKED_FLAGS.has(flag)) ||
  line.candidates.some((c) => c.unitDiffers);

/** V4: what else was asked for, each a link to the screen where the person does it themselves. */
export const INTENT_LINKS: Record<string, { href: string; key: Key }> = {
  checkout: { href: '/cart', key: 'intentCheckout' },
  pay: { href: '/account/orders', key: 'intentPay' },
  order_status: { href: '/account/support/ask', key: 'intentStatus' },
};

export const LINE_ERROR_KEYS: Record<string, Key> = {
  VOICE_LINE_UNCHECKED: 'errUnchecked',
  CHOOSE: 'errChoose',
  NOT_OFFERED: 'errNotOffered',
  AI_CALL_UNKNOWN: 'errCallUnknown',
  VOICE_OFF: 'errOff',
  QUANTITY_INVALID: 'errQuantity',
  BELOW_MINIMUM: 'errQuantity',
  ABOVE_MAXIMUM: 'errQuantity',
  OUT_OF_STOCK: 'errQuantity',
};
export const lineErrorKey = (code: string): Key => LINE_ERROR_KEYS[code] ?? 'errGeneric';

/** One drafted line on the page: as last matched, what the person chose, and what came of it. */
export interface LineState {
  line: VoiceLine;
  /** The product chosen and the tick, kept across a refusal. */
  chosen: string | null;
  ticked: boolean;
  confirmed: { quantity: number; unit: string | null } | null;
  problem: { code: string; checks: string[] } | null;
}
export const lineStateOf = (line: VoiceLine): LineState => ({
  line,
  chosen: line.candidates.length === 1 ? line.candidates[0]!.variantId : null,
  ticked: false,
  confirmed: null,
  problem: null,
});

export interface LineForm {
  act: 'match' | 'confirm';
  callId: string;
  source: VoiceSource;
  words: string;
  quantity: number | null;
  variantId: string | null;
  heardQuantity: number | null;
  heardUnit: VoiceUnit | null;
  unclear: boolean;
  checked: boolean;
}

const whole = (value: FormDataEntryValue | null): number | null => {
  const written = String(value ?? '').trim();
  const n = Number(written);
  return /^\d{1,8}$/.test(written) && n >= 1 && n <= MAX_QUANTITY ? n : null;
};

/** A line's form as core-api takes it; null for anything malformed. */
export function readLineForm(form: FormData): LineForm | null {
  const callId = String(form.get('callId') ?? '');
  const words = String(form.get('words') ?? '').trim();
  const variantId = String(form.get('variantId') ?? '');
  const source = form.get('source') === 'audio' ? 'audio' : 'typed';
  if (!CALL_ID.test(callId) || words.length < MIN_TEXT || words.length > MAX_WORDS) return null;
  if (variantId && !VARIANT_ID.test(variantId)) return null;
  return {
    act: form.get('act') === 'match' ? 'match' : 'confirm',
    callId,
    source,
    words,
    quantity: whole(form.get('quantity')),
    variantId: variantId || null,
    heardQuantity: whole(form.get('heardQuantity')),
    heardUnit: unitOf(form.get('heardUnit')),
    unclear: form.get('unclear') === '1',
    checked: form.get('checked') === 'on',
  };
}

/** The checks a refusal names (`VOICE_LINE_UNCHECKED`), as the page words them. */
export function refusedChecks(error: unknown): string[] {
  const checks = (error as { error?: { details?: { checks?: unknown } } } | undefined)?.error
    ?.details?.checks;
  return strings(checks).filter((check) => Object.hasOwn(CHECK_KEYS, check));
}

export interface AnswerCite {
  key: string;
  text: string;
  stale: boolean;
  source: { kind: string; id: string | null; label: string; at: string | null };
}
export interface AnswerRecord {
  id: string;
  kind: string;
  checkoutId: string | null;
  label: string;
  status: string;
  at: string;
  stale: boolean;
}
export interface SupportAnswer {
  points: { text: string; cites: AnswerCite[] }[] | null;
  reason: string | null;
  records: AnswerRecord[];
  asOf: string | null;
  handoffOrderId: string | null;
}
/** What asking answered: undefined until asked. */
export type AnswerState = SupportAnswer | undefined;

const NO_ANSWER: SupportAnswer = {
  points: null,
  reason: 'failed',
  records: [],
  asOf: null,
  handoffOrderId: null,
};
export const noAnswer = (reason: string): SupportAnswer => ({ ...NO_ANSWER, reason });

const readRecord = (value: unknown): AnswerRecord | null => {
  const r = value as Partial<Record<keyof AnswerRecord, unknown>> | null;
  if (!r || typeof r !== 'object' || !ORDER_ID.test(text(r.id))) return null;
  return {
    id: text(r.id),
    kind: text(r.kind),
    checkoutId: CHECKOUT_ID.test(text(r.checkoutId)) ? text(r.checkoutId) : null,
    label: text(r.label),
    status: text(r.status),
    at: text(r.at),
    stale: r.stale === true,
  };
};

const readCite = (value: unknown): AnswerCite | null => {
  const c = value as Partial<Record<keyof AnswerCite, unknown>> | null;
  const source = c?.source as Partial<Record<keyof AnswerCite['source'], unknown>> | null;
  if (!c || typeof c !== 'object' || !source || typeof source !== 'object') return null;
  return {
    key: text(c.key),
    text: text(c.text),
    stale: c.stale === true,
    source: {
      kind: text(source.kind),
      id: text(source.id) || null,
      label: text(source.label),
      at: text(source.at) || null,
    },
  };
};

/** The answer as core-api sent it; anything else reads as no answer just now. */
export function readAnswer(data: unknown): SupportAnswer {
  const body = data as
    | {
        answer?: { points?: unknown } | null;
        reason?: unknown;
        records?: unknown;
        asOf?: unknown;
        handoff?: { orderId?: unknown };
      }
    | undefined;
  if (!body || typeof body !== 'object') return NO_ANSWER;
  const written = body.answer?.points;
  const points = Array.isArray(written)
    ? (written as { text?: unknown; cites?: unknown }[]).map((point) => ({
        text: text(point.text),
        cites: list(point.cites).flatMap((c) => readCite(c) ?? []),
      }))
    : null;
  const handoff = text(body.handoff?.orderId);
  return {
    points,
    reason: points ? null : text(body.reason) || 'failed',
    records: list(body.records).flatMap((r) => readRecord(r) ?? []),
    asOf: text(body.asOf) || null,
    handoffOrderId: ORDER_ID.test(handoff) ? handoff : null,
  };
}

const ANSWER_KEYS: Record<string, Key> = {
  question: 'answerQuestion',
  not_evaluated: 'askOffNotEvaluated',
  disabled: 'answerDisabled',
  quota: 'answerQuota',
  no_records: 'answerNoRecords',
  unknown: 'answerUnknown',
};
/** Why there is no answer; anything else (a refusal, an answer not held to its orders) reads as "not just now". */
export const answerReasonKey = (reason: string): Key => ANSWER_KEYS[reason] ?? 'answerNotNow';

const STATUS_KEYS: Record<string, Key> = {
  pending_payment: 'statusPendingPayment',
  paid: 'statusPaid',
  confirmed: 'statusConfirmed',
  dispatched: 'statusDispatched',
  delivered: 'statusDelivered',
  claimed: 'statusClaimed',
  returning: 'statusReturning',
  released: 'statusReleased',
  refunding: 'statusRefunding',
  refunded: 'statusRefunded',
  cancelled: 'statusCancelled',
};
export const statusKey = (status: string): Key => STATUS_KEYS[status] ?? 'statusOther';

/** An order's own page: a shop order's is its checkout's, a project order's its own. */
export const recordHref = (record: Pick<AnswerRecord, 'id' | 'kind' | 'checkoutId'>): string =>
  record.kind === 'marketplace' && record.checkoutId
    ? `/account/orders/${record.checkoutId}`
    : `/account/materials-orders/${record.id}`;

/** Where a citation links: its order's page, its payment's, or nowhere (what is not held). */
export function citeHref(cite: AnswerCite, records: readonly AnswerRecord[]): string | null {
  const id = cite.source.id ?? '';
  if (cite.source.kind === 'payment') {
    return CHECKOUT_ID.test(id) ? `/account/orders/${id}` : null;
  }
  const record = cite.source.kind === 'order' ? records.find((r) => r.id === id) : undefined;
  return record ? recordHref(record) : null;
}

/**
 * V11: the support request's form, about the order when one is named and the form can name it
 * (a project's materials order; a shop order is chosen there by the person).
 */
export const handoffHref = (answer: Pick<SupportAnswer, 'handoffOrderId' | 'records'>): string => {
  const record = answer.records.find((r) => r.id === answer.handoffOrderId);
  return record && record.kind === 'project'
    ? `/account/support/new?${new URLSearchParams({ orderId: record.id }).toString()}`
    : '/account/support/new';
};
