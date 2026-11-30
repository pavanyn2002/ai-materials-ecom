'use server';
// Voice order drafts and support answers on the web (docs/design/voice-support.md §5; plan
// TD-25): a recording sent for its transcript, a transcript sent for its draft, one drafted line
// matched again or confirmed into the cart, and a question about the person's own orders. Each
// checks the session and calls core-api as the customer, which holds every draft to what was
// said, works out every second check and reads only the caller's orders. The answers are the
// forms' states, shown once and never stored here; the place is the visitor's own.
import { errorCode } from '../../lib/account/messages';
import { coreApi, requireCustomer } from '../../lib/account/session';
import {
  audioTypeOf,
  BASE64,
  MAX_TEXT,
  MIN_TEXT,
  noAnswer,
  readAnswer,
  readDraft,
  readLine,
  readLineForm,
  readTranscript,
  refusedChecks,
  unitOf,
  WEB_AUDIO_KB,
  type AnswerState,
  type DraftState,
  type LineState,
  type TranscriptState,
} from '../../lib/account/voice';
import { visitorPlace } from '../../lib/site-data';

const VOICE = '/account/voice';
const ASK = '/account/support/ask';
/** Base64 writes three bytes as four characters. */
const MAX_AUDIO_CHARS = Math.ceil((WEB_AUDIO_KB * 1024 * 4) / 3) + 4;

const placeBody = async () => {
  const { place } = await visitorPlace();
  return { city: place.city, ...(place.pincode ? { pincode: place.pincode } : {}) };
};

/** A recording's words: core-api's answer, or `failed` when the call itself did. */
export async function transcribeVoice(
  _previous: TranscriptState,
  form: FormData,
): Promise<TranscriptState> {
  const audio = String(form.get('audio') ?? '');
  const contentType = audioTypeOf(String(form.get('contentType') ?? ''));
  const next = form.get('next') === ASK ? ASK : VOICE;
  if (!contentType || !BASE64.test(audio)) return { text: null, reason: 'failed' };
  if (audio.length > MAX_AUDIO_CHARS) return { text: null, reason: 'too_long' };
  const customer = await requireCustomer(next);
  try {
    const { data } = await coreApi(customer.token).POST('/v1/voice/transcripts', {
      body: { audio, contentType },
    });
    return readTranscript(data);
  } catch {
    return { text: null, reason: 'failed' };
  }
}

/** The draft of what the person said or typed, as they left the words. */
export async function draftVoiceOrder(_previous: DraftState, form: FormData): Promise<DraftState> {
  const text = String(form.get('text') ?? '').trim();
  if (text.length < MIN_TEXT || text.length > MAX_TEXT) return { draft: null, reason: 'text' };
  const customer = await requireCustomer(VOICE);
  try {
    const { data } = await coreApi(customer.token).POST('/v1/voice/order-drafts', {
      body: {
        text,
        source: form.get('source') === 'audio' ? 'audio' : 'typed',
        ...(await placeBody()),
      },
    });
    return readDraft(data);
  } catch {
    return { draft: null, reason: 'failed' };
  }
}

/**
 * One drafted line: matched again after the person changed its words, or confirmed into their
 * cart. core-api refuses a line whose second checks were not ticked; the page then asks for them.
 */
export async function voiceLineAction(previous: LineState, form: FormData): Promise<LineState> {
  const parsed = readLineForm(form);
  const refused = (code: string, checks: string[] = []): LineState => ({
    ...previous,
    line: parsed
      ? { ...previous.line, words: parsed.words, quantity: parsed.quantity }
      : previous.line,
    chosen: parsed?.variantId ?? previous.chosen,
    ticked: parsed?.checked ?? previous.ticked,
    confirmed: null,
    problem: { code, checks },
  });
  if (!parsed) return refused('GENERIC');
  const customer = await requireCustomer(VOICE);
  const api = coreApi(customer.token);
  const place = await placeBody();
  try {
    if (parsed.act === 'match') {
      const { data, error } = await api.POST('/v1/voice/order-drafts/lines', {
        body: {
          words: parsed.words,
          quantity: parsed.quantity,
          unit: unitOf(previous.line.unit),
          ...place,
        },
      });
      const line = readLine(data?.line);
      if (!line) return refused(errorCode(error));
      return {
        line: { ...line, lineNo: previous.line.lineNo, unit: previous.line.unit },
        chosen: line.candidates.length === 1 ? line.candidates[0]!.variantId : null,
        ticked: false,
        confirmed: null,
        problem: null,
      };
    }
    if (!parsed.variantId || parsed.quantity === null) return refused('CHOOSE');
    const { data, error } = await api.POST('/v1/voice/order-drafts/confirm', {
      body: {
        callId: parsed.callId,
        variantId: parsed.variantId,
        quantity: parsed.quantity,
        heardQuantity: parsed.heardQuantity,
        heardUnit: parsed.heardUnit,
        unclear: parsed.unclear,
        source: parsed.source,
        checked: parsed.checked,
        ...place,
      },
    });
    if (!data) return refused(errorCode(error), refusedChecks(error));
    return {
      ...refused('GENERIC'),
      confirmed: {
        quantity: data.confirmation.quantity,
        unit: data.confirmation.sellingUnit,
      },
      problem: null,
    };
  } catch {
    return refused('GENERIC');
  }
}

/** An answer about the person's own orders: core-api's, or `failed` when the call itself did. */
export async function askSupport(_previous: AnswerState, form: FormData): Promise<AnswerState> {
  const question = String(form.get('question') ?? '').trim();
  if (question.length < MIN_TEXT || question.length > MAX_TEXT) return noAnswer('question');
  const customer = await requireCustomer(ASK);
  try {
    const { data } = await coreApi(customer.token).POST('/v1/voice/support-answers', {
      body: { question },
    });
    return readAnswer(data);
  } catch {
    return noAnswer('failed');
  }
}
