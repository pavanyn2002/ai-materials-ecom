// Voice order drafts and support answers on the web (docs/design/voice-support.md §2, §3, V3 to
// V11; plan TD-25): every reason, flag, check, refusal and status has its words in English,
// Hindi and Kannada; what core-api answers is read without trusting its shape; a drafted line's
// form is read only as core-api takes it; a draft is shown labelled as AI's with each line's own
// "Add to cart"; an answer is shown with its sources, their times and links, stale and unknown
// said, and the way to a person always there.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { tradeVoice } from '../src/i18n/messages/trade-voice';
import { moment } from '../src/lib/account/format';
import {
  answerReasonKey,
  audioTypeOf,
  base64Of,
  CHECK_KEYS,
  citeHref,
  draftReasonKey,
  FLAG_KEYS,
  handoffHref,
  INTENT_LINKS,
  LINE_ERROR_KEYS,
  lineErrorKey,
  noAnswer,
  readAnswer,
  readLineForm,
  readTranscript,
  recordHref,
  refusedChecks,
  statusKey,
  transcriptReasonKey,
  type AnswerState,
} from '../src/lib/account/voice';

vi.mock('../src/app/actions/voice', () => ({
  transcribeVoice: async () => undefined,
  draftVoiceOrder: async () => undefined,
  voiceLineAction: async (previous: unknown) => previous,
  askSupport: async () => undefined,
}));

const { SupportAnswerView } = await import('../src/components/account/support-answer');
const { SupportAsk } = await import('../src/components/account/support-ask');

const LANGUAGES = ['en', 'hi', 'kn'] as const;
const CALL = 'aic_01M4T0000000000000000000C1';
const TILES = 'var_01M4T0000000000000000000V1';
const ORDER = 'mto_01M4T0000000000000000000R1';
const PROJECT_ORDER = 'mto_01M4T0000000000000000000R2';
const CHECKOUT = 'chk_01M4T0000000000000000000K1';

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return f;
};

describe('the words', () => {
  it('has a message for every reason, flag, check, refusal and status in each language', () => {
    const keys = [
      ...Object.values(FLAG_KEYS),
      ...Object.values(CHECK_KEYS),
      ...Object.values(LINE_ERROR_KEYS),
      ...Object.values(INTENT_LINKS).map((link) => link.key),
      lineErrorKey('SOMETHING_ELSE'),
      ...['text', 'not_evaluated', 'disabled', 'quota', 'nothing_heard', 'failed'].map(
        draftReasonKey,
      ),
      ...['not_evaluated', 'disabled', 'empty', 'too_long', 'mic', 'unavailable'].map(
        transcriptReasonKey,
      ),
      ...[
        'question',
        'not_evaluated',
        'disabled',
        'quota',
        'no_records',
        'unknown',
        'ungrounded',
      ].map(answerReasonKey),
      ...['pending_payment', 'paid', 'dispatched', 'delivered', 'cancelled', 'new_state'].map(
        statusKey,
      ),
    ];
    for (const language of LANGUAGES) {
      for (const key of keys) {
        expect(tradeVoice[language][key], `${language} ${key}`).toBeTruthy();
      }
    }
  });

  it('says a refusal or an answer not held to its orders as "not just now", never its cause', () => {
    for (const reason of ['refused', 'invalid_output', 'failed', 'ungrounded', 'anything']) {
      expect(answerReasonKey(reason)).toBe('answerNotNow');
    }
    expect(answerReasonKey('unknown')).toBe('answerUnknown');
    expect(draftReasonKey('refused')).toBe('reasonFailed');
    expect(transcriptReasonKey('failed')).toBe('heardUnavailable');
  });
});

describe('a recording', () => {
  it('names its type as core-api does, and is written as base64', () => {
    expect(audioTypeOf('audio/webm;codecs=opus')).toBe('audio/webm');
    expect(audioTypeOf('AUDIO/MP4')).toBe('audio/mp4');
    expect(audioTypeOf('video/mp4')).toBeNull();
    expect(base64Of(new TextEncoder().encode('transcript:ten bags'))).toBe(
      Buffer.from('transcript:ten bags').toString('base64'),
    );
    const long = new Uint8Array(100_000).fill(7);
    expect(base64Of(long)).toBe(Buffer.from(long).toString('base64'));
  });

  it('reads the transcript, or the reason there is none', () => {
    expect(readTranscript({ transcript: { text: 'ten bags', language: 'en-IN' } })).toEqual({
      text: 'ten bags',
    });
    expect(readTranscript({ transcript: null, reason: 'empty' })).toEqual({
      text: null,
      reason: 'empty',
    });
    expect(readTranscript(undefined)).toEqual({ text: null, reason: 'failed' });
    expect(readTranscript({ transcript: { text: 7 } })).toEqual({ text: null, reason: 'failed' });
  });
});

describe('a drafted line’s form', () => {
  const good = {
    act: 'confirm',
    callId: CALL,
    source: 'audio',
    words: ' grey floor tile ',
    quantity: '15',
    variantId: TILES,
    heardQuantity: '15',
    heardUnit: 'box',
    unclear: '1',
    checked: 'on',
  };

  it('is read as core-api takes it', () => {
    expect(readLineForm(form(good))).toEqual({
      act: 'confirm',
      callId: CALL,
      source: 'audio',
      words: 'grey floor tile',
      quantity: 15,
      variantId: TILES,
      heardQuantity: 15,
      heardUnit: 'box',
      unclear: true,
      checked: true,
    });
    expect(
      readLineForm(form({ act: 'match', callId: CALL, words: 'river sand', quantity: '' })),
    ).toEqual({
      act: 'match',
      callId: CALL,
      source: 'typed',
      words: 'river sand',
      quantity: null,
      variantId: null,
      heardQuantity: null,
      heardUnit: null,
      unclear: false,
      checked: false,
    });
  });

  it('refuses anything malformed, and drops figures and units that are not ones', () => {
    expect(readLineForm(form({ ...good, callId: 'made-up' }))).toBeNull();
    expect(readLineForm(form({ ...good, words: 'x' }))).toBeNull();
    expect(readLineForm(form({ ...good, words: 'x'.repeat(121) }))).toBeNull();
    expect(readLineForm(form({ ...good, variantId: 'var_1' }))).toBeNull();
    expect(readLineForm(form({ ...good, quantity: '1e3' }))?.quantity).toBeNull();
    expect(readLineForm(form({ ...good, quantity: '0' }))?.quantity).toBeNull();
    expect(readLineForm(form({ ...good, quantity: '-4' }))?.quantity).toBeNull();
    expect(readLineForm(form({ ...good, heardUnit: 'cartloads' }))?.heardUnit).toBeNull();
    expect(readLineForm(form({ ...good, source: 'telepathy' }))?.source).toBe('typed');
  });

  it('reads the checks a refusal names, and only checks it has words for', () => {
    expect(
      refusedChecks({
        error: {
          code: 'VOICE_LINE_UNCHECKED',
          details: { checks: ['quantity_sounds_alike', 'unit_differs', 'constructor', 7] },
        },
      }),
    ).toEqual(['quantity_sounds_alike', 'unit_differs']);
    expect(refusedChecks(undefined)).toEqual([]);
    expect(lineErrorKey('VOICE_LINE_UNCHECKED')).toBe('errUnchecked');
    expect(lineErrorKey('CART_FULL')).toBe('errGeneric');
  });
});

const ANSWER = {
  answer: {
    points: [
      {
        text: 'Order 1 was dispatched on 2026-11-18 15:30 IST.',
        cites: [
          {
            key: 'f2',
            text: 'Order 1: dispatched on 2026-11-18 15:30 IST.',
            stale: true,
            source: {
              kind: 'order',
              id: ORDER,
              label: 'Kaveri Supplies · 2026-11-18',
              at: '2026-11-18T10:00:00.000Z',
            },
          },
          {
            key: 'f4',
            text: 'The payment for Order 1 is "paid" since 2026-11-18 10:10 IST.',
            stale: false,
            source: {
              kind: 'payment',
              id: CHECKOUT,
              label: 'Kaveri Supplies · 2026-11-18',
              at: '2026-11-18T04:40:00.000Z',
            },
          },
          {
            key: 'f5',
            text: 'The records hold no live location of a consignment.',
            stale: false,
            source: { kind: 'assumption', id: null, label: 'x', at: null },
          },
        ],
      },
    ],
    meta: { aiGenerated: true, purpose: 'support_answer', callId: CALL },
  },
  reason: null,
  records: [
    {
      id: ORDER,
      kind: 'marketplace',
      checkoutId: CHECKOUT,
      label: 'Kaveri Supplies · 2026-11-18',
      status: 'dispatched',
      placedAt: '2026-11-18T04:35:00.000Z',
      at: '2026-11-18T10:00:00.000Z',
      stale: true,
    },
    {
      id: PROJECT_ORDER,
      kind: 'project',
      checkoutId: null,
      label: 'Second Seller · 2026-11-10',
      status: 'delivered',
      placedAt: '2026-11-10T04:35:00.000Z',
      at: '2026-11-12T10:00:00.000Z',
      stale: false,
    },
  ],
  asOf: '2026-11-20T06:00:00.000Z',
  handoff: { orderId: ORDER },
};

describe('a support answer', () => {
  it('is read as core-api sent it, with its orders and the order a request would be about', () => {
    const read = readAnswer(ANSWER);
    expect(read.points).toHaveLength(1);
    expect(read.reason).toBeNull();
    expect(read.records.map((r) => r.id)).toEqual([ORDER, PROJECT_ORDER]);
    expect(read.handoffOrderId).toBe(ORDER);
    const none = readAnswer({ ...ANSWER, answer: null, reason: 'unknown' });
    expect(none).toMatchObject({ points: null, reason: 'unknown' });
    expect(none.records).toHaveLength(2);
    expect(readAnswer('nope')).toEqual(noAnswer('failed'));
    // An order that is no order's id is not a record, and links nowhere.
    expect(
      readAnswer({ ...ANSWER, records: [{ ...ANSWER.records[0], id: '../../admin' }, 5] }).records,
    ).toEqual([]);
  });

  it('links each citation to its own order’s page, a payment to its checkout’s, the rest nowhere', () => {
    const read = readAnswer(ANSWER);
    const [order, payment, assumption] = read.points![0]!.cites;
    expect(citeHref(order!, read.records)).toBe(`/account/orders/${CHECKOUT}`);
    expect(citeHref(payment!, read.records)).toBe(`/account/orders/${CHECKOUT}`);
    expect(citeHref(assumption!, read.records)).toBeNull();
    // A citation of an order that is not among those read links nowhere.
    expect(citeHref(order!, [])).toBeNull();
    expect(recordHref(read.records[1]!)).toBe(`/account/materials-orders/${PROJECT_ORDER}`);
    expect(handoffHref(read)).toBe('/account/support/new');
    expect(handoffHref({ ...read, handoffOrderId: PROJECT_ORDER })).toBe(
      `/account/support/new?orderId=${PROJECT_ORDER}`,
    );
  });

  it('is shown with its sources, their times and links, what may be out of date, and the hand-off', () => {
    const html = renderToStaticMarkup(<SupportAnswerView state={readAnswer(ANSWER)} locale="en" />);
    expect(html).toContain('Drafted by AI.');
    expect(html).toContain('Order 1 was dispatched on 2026-11-18 15:30 IST.');
    const changed = moment('2026-11-18T10:00:00.000Z');
    expect(html).toContain(`Kaveri Supplies · 2026-11-18, last changed ${changed}`);
    expect(html).toContain(`href="/account/orders/${CHECKOUT}"`);
    expect(html).toContain('May be out of date');
    expect(html).toContain('What the records do not hold');
    // The record's own statement beneath the point.
    expect(html).toContain('Order 1: dispatched on 2026-11-18 15:30 IST.');
    // The plain list: every order read, its state in words, and when it last changed.
    expect(html).toContain('Your recent orders');
    expect(html).toContain(`On its way, last changed ${changed}`);
    expect(html).toContain('Not changed for a while: it may be out of date.');
    expect(html).toContain(`href="/account/materials-orders/${PROJECT_ORDER}"`);
    expect(html).toContain('Ask a person at Support');
    expect(html).toContain('href="/account/support/new"');
  });

  it('says unknown, no orders and "not just now" in each language, always with the hand-off', () => {
    const states: [AnswerState, 'answerUnknown' | 'answerNoRecords' | 'answerNotNow'][] = [
      [readAnswer({ ...ANSWER, answer: null, reason: 'unknown' }), 'answerUnknown'],
      [noAnswer('no_records'), 'answerNoRecords'],
      [readAnswer({ ...ANSWER, answer: null, reason: 'ungrounded' }), 'answerNotNow'],
      [noAnswer('failed'), 'answerNotNow'],
    ];
    for (const language of LANGUAGES) {
      for (const [state, key] of states) {
        const html = renderToStaticMarkup(<SupportAnswerView state={state} locale={language} />);
        expect(html).toContain(tradeVoice[language][key]);
        expect(html).toContain(tradeVoice[language].handoff);
        expect(html).not.toContain('data-slot="answer-point"');
      }
    }
    expect(renderToStaticMarkup(<SupportAnswerView state={undefined} locale="en" />)).toBe('');
    const page = renderToStaticMarkup(
      <SupportAsk audio={{ enabled: false, maxKb: 1024 }} maxChars={1000} />,
    );
    expect(page).toContain('name="question"');
    expect(page).toContain('Only your own orders are read.');
    expect(page).not.toContain('Ask a person at Support');
  });
});
