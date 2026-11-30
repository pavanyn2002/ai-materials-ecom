// Voice ordering and support answers as they change on the page (docs/design/voice-support.md §2,
// §3; plan TD-25): the recorder records, stops by itself, sends once and hands back the words,
// or says why it cannot; leaving the page drops the recording unsent; the words heard fill the box
// to correct; and what core-api sends is read without trusting its shape. A drafted line's states
// are in voice-draft-states.test.tsx; voice.test.tsx has the first render of each.
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeVoice } from '../src/i18n/messages/trade-voice';
import {
  base64Of,
  citeHref,
  handoffHref,
  lineStateOf,
  readAnswer,
  readDraft,
  readLineForm,
  type AnswerState,
  type LineState,
  type VoiceLine,
} from '../src/lib/account/voice';
import { current, elements, mount, textOf, type Found } from './shallow';

const hooks = vi.hoisted(() => ({
  /** The state a line's or a draft's `useActionState` shows, given the one it starts from. */
  state: null as null | ((initial: unknown) => unknown),
  pending: false,
  transcribeVoice: vi.fn(),
}));

vi.mock('react', async (importOriginal) => {
  const real = await importOriginal<typeof import('react')>();
  return {
    ...real,
    useState: (initial: unknown) =>
      current.shallow ? current.shallow.useState(initial) : real.useState(initial),
    useRef: (initial: unknown) =>
      current.shallow ? current.shallow.useRef(initial) : real.useRef(initial),
    useEffect: (effect: () => void | (() => void), deps?: unknown[]) =>
      current.shallow ? current.shallow.useEffect(effect) : real.useEffect(effect, deps),
    useActionState: (action: never, initial: unknown) => {
      if (current.shallow) return current.shallow.useActionState(action, initial);
      if (hooks.state) return [hooks.state(initial), () => undefined, hooks.pending];
      return real.useActionState(action, initial);
    },
  };
});
// Called outside React's render, the client components read English from here.
vi.mock('../src/i18n/client', async () => {
  const { translator } = await import('../src/i18n/catalogue');
  return {
    useLocale: () => 'en',
    useT: (catalogue: Parameters<typeof translator>[1]) => translator('en', catalogue),
  };
});
vi.mock('../src/app/actions/voice', () => ({
  transcribeVoice: hooks.transcribeVoice,
  draftVoiceOrder: async () => undefined,
  voiceLineAction: async (previous: unknown) => previous,
  askSupport: async () => undefined,
}));

const { VoiceRecorder } = await import('../src/components/account/voice-recorder');
const { SupportAsk } = await import('../src/components/account/support-ask');
const { SupportAnswerView } = await import('../src/components/account/support-answer');

const en = tradeVoice.en;
const CALL = 'aic_01M4T0000000000000000000C1';
const TILES = 'var_01M4T0000000000000000000V1';
const ORDER = 'mto_01M4T0000000000000000000R1';
const CHECKOUT = 'chk_01M4T0000000000000000000K1';
const SPOKEN = 'ten bags of cement';

// --- The browser's recorder, played by the test --------------------------------------------

let said: Blob[] = [];
const track = { stop: vi.fn() };
const getUserMedia = vi.fn();

class FakeRecorder {
  static made: FakeRecorder[] = [];
  state: 'inactive' | 'recording' = 'inactive';
  readonly mimeType = 'audio/webm;codecs=opus';
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  /** As in a browser, the recording's data and its end arrive after `stop()` returns. */
  stop = vi.fn(() => {
    this.state = 'inactive';
    setImmediate(() => {
      for (const data of said) this.ondataavailable?.({ data });
      this.onstop?.();
    });
  });
  constructor() {
    FakeRecorder.made.push(this);
  }
  start() {
    this.state = 'recording';
  }
}

/** Lets the awaited microphone and the recording's bytes settle. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

function recorder(maxKb = 1024) {
  const onHeard = vi.fn();
  const page = mount(VoiceRecorder, { maxKb, next: '/account/voice', onHeard });
  const find = (test: (el: Found) => boolean) => elements(page.view()).find(test);
  const button = () => find((el) => el.type === 'button')!;
  return {
    onHeard,
    unmount: page.unmount,
    button,
    press: () => (button().props.onClick as () => void)(),
    status: () => textOf(find((el) => el.props.role === 'status')),
    problem: () => {
      const alert = find((el) => el.props.role === 'alert');
      return alert ? textOf(alert) : null;
    },
    hint: () => textOf(find((el) => el.type === 'small')),
  };
}

/** Records and stops, as the person does. */
async function recordAndStop(page: ReturnType<typeof recorder>) {
  page.press();
  await settle();
  page.press();
  await settle();
}

beforeEach(() => {
  said = [new Blob([]), new Blob([SPOKEN])];
  FakeRecorder.made = [];
  track.stop.mockReset();
  getUserMedia.mockReset().mockResolvedValue({ getTracks: () => [track] });
  hooks.transcribeVoice.mockReset();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  vi.stubGlobal('MediaRecorder', FakeRecorder);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  hooks.state = null;
  hooks.pending = false;
});

describe('the recorder', () => {
  it('offers Record and its time limit, and says nothing before recording', () => {
    // Act
    const page = recorder();

    // Assert
    expect(textOf(page.button())).toBe(en.record);
    expect(page.button().props.disabled).toBe(false);
    expect(page.hint()).toBe('Up to 45 seconds. Your recording is turned into words and not kept.');
    expect(page.status()).toBe('');
    expect(page.problem()).toBeNull();
  });

  it('records, stops on Stop, sends the recording once and hands back the words heard', async () => {
    // Arrange
    let answer!: (value: unknown) => void;
    hooks.transcribeVoice.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const page = recorder();

    // Act: start
    page.press();
    await settle();

    // Assert: recording, with only the microphone asked for
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(page.status()).toBe(en.recording);
    expect(textOf(page.button())).toBe(en.stop);

    // Act: stop, pressed twice before the recording has ended
    page.press();
    page.press();
    await settle();

    // Assert: stopped once, the microphone let go, and the words being written down
    expect(FakeRecorder.made[0]!.stop).toHaveBeenCalledTimes(1);
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(page.status()).toBe(en.sending);
    expect(textOf(page.button())).toBe(en.record);
    expect(page.button().props.disabled).toBe(true);
    await vi.waitFor(() => expect(hooks.transcribeVoice).toHaveBeenCalledTimes(1));
    const form = hooks.transcribeVoice.mock.calls[0]![1] as FormData;
    expect(form.get('audio')).toBe(base64Of(new TextEncoder().encode(SPOKEN)));
    expect(form.get('contentType')).toBe('audio/webm;codecs=opus');
    expect(form.get('next')).toBe('/account/voice');

    // Act: the words come back
    answer({ text: SPOKEN });

    // Assert
    await vi.waitFor(() => expect(page.onHeard).toHaveBeenCalledWith(SPOKEN));
    expect(page.status()).toBe('');
    expect(page.button().props.disabled).toBe(false);
    expect(page.problem()).toBeNull();
  });

  it('stops by itself after 45 seconds and sends what it heard', async () => {
    // Arrange
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    hooks.transcribeVoice.mockResolvedValue({ text: SPOKEN });
    const page = recorder();
    page.press();
    await settle();

    // Act
    vi.advanceTimersByTime(44_999);
    const early = FakeRecorder.made[0]!.stop.mock.calls.length;
    vi.advanceTimersByTime(1);

    // Assert
    expect(early).toBe(0);
    expect(FakeRecorder.made[0]!.stop).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
    await vi.waitFor(() => expect(page.onHeard).toHaveBeenCalledWith(SPOKEN));
  });

  it('refuses a recording longer than the page sends, without sending it', async () => {
    // Arrange: core-api would take 5 MB, but the page sends at most 700 KB.
    said = [new Blob([new Uint8Array(701 * 1024)])];
    const page = recorder(5_000);

    // Act
    await recordAndStop(page);

    // Assert
    expect(page.problem()).toBe(en.tooLong);
    expect(page.status()).toBe('');
    await settle();
    expect(hooks.transcribeVoice).not.toHaveBeenCalled();
  });

  it('refuses a recording over what core-api takes when that is less than the page sends', async () => {
    // Arrange
    said = [new Blob([new Uint8Array(2 * 1024)])];
    const page = recorder(1);

    // Act
    await recordAndStop(page);

    // Assert
    expect(page.problem()).toBe(en.tooLong);
    expect(hooks.transcribeVoice).not.toHaveBeenCalled();
  });

  it.each([
    ['nothing could be heard', { text: null, reason: 'empty' }, en.heardNothing],
    ['the answer is not one', undefined, en.heardUnavailable],
    ['speech is not switched on', { text: null, reason: 'disabled' }, en.reasonDisabled],
  ])('asks the person to type when %s', async (_case, answer, words) => {
    // Arrange
    hooks.transcribeVoice.mockResolvedValue(answer);
    const page = recorder();

    // Act
    await recordAndStop(page);

    // Assert
    await vi.waitFor(() => expect(page.problem()).toBe(words));
    expect(page.onHeard).not.toHaveBeenCalled();
    expect(page.status()).toBe('');
  });

  it('asks the person to type when sending the recording fails', async () => {
    // Arrange
    hooks.transcribeVoice.mockRejectedValue(new Error('network'));
    const page = recorder();

    // Act
    await recordAndStop(page);

    // Assert
    await vi.waitFor(() => expect(page.problem()).toBe(en.heardUnavailable));
    expect(page.onHeard).not.toHaveBeenCalled();
  });

  it('asks the person to type without a microphone, and forgets that when they try again', async () => {
    // Arrange
    getUserMedia.mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'));
    const page = recorder();

    // Act
    page.press();
    await settle();
    const denied = page.problem();
    page.press();
    await settle();

    // Assert
    expect(denied).toBe(en.micDenied);
    expect(textOf(page.button())).toBe(en.stop);
    expect(page.problem()).toBeNull();
    expect(FakeRecorder.made).toHaveLength(1);
  });

  it('drops what is being recorded, unsent, when the person leaves the page', async () => {
    // Arrange
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const page = recorder();
    page.press();
    await settle();

    // Act
    page.unmount();
    vi.advanceTimersByTime(60_000);
    await settle();

    // Assert: stopped once on leaving (the timer was cleared), the microphone let go, nothing sent
    expect(FakeRecorder.made[0]!.stop).toHaveBeenCalledTimes(1);
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(hooks.transcribeVoice).not.toHaveBeenCalled();
  });

  it('stops nothing on leaving when nothing is being recorded', async () => {
    // Arrange
    hooks.transcribeVoice.mockResolvedValue({ text: SPOKEN });
    const idle = recorder();
    const done = recorder();
    await recordAndStop(done);
    await vi.waitFor(() => expect(done.onHeard).toHaveBeenCalledTimes(1));

    // Act
    idle.unmount();
    done.unmount();

    // Assert
    expect(FakeRecorder.made).toHaveLength(1);
    expect(FakeRecorder.made[0]!.stop).toHaveBeenCalledTimes(1);
    expect(hooks.transcribeVoice).toHaveBeenCalledTimes(1);
  });

  it('lets the microphone go when the browser gives it but cannot record it', async () => {
    // Arrange
    vi.stubGlobal(
      'MediaRecorder',
      class {
        constructor() {
          throw new DOMException('no recorder for this stream', 'NotSupportedError');
        }
      },
    );
    const page = recorder();

    // Act
    page.press();
    await settle();

    // Assert
    expect(page.problem()).toBe(en.micDenied);
    expect(textOf(page.button())).toBe(en.record);
    expect(track.stop).toHaveBeenCalledTimes(1);
  });

  it('records nothing and lets the microphone go when the person leaves before it is given', async () => {
    // Arrange
    let give: (stream: unknown) => void = () => undefined;
    getUserMedia.mockReturnValueOnce(new Promise((resolve) => (give = resolve)));
    const page = recorder();
    page.press();

    // Act
    page.unmount();
    give({ getTracks: () => [track] });
    await settle();
    await settle();

    // Assert
    expect(FakeRecorder.made).toHaveLength(0);
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(hooks.transcribeVoice).not.toHaveBeenCalled();
  });
});

// --- A drafted line, as the answers below read it ------------------------------------------

const LINE: VoiceLine = {
  lineNo: 1,
  words: 'grey floor tile',
  quantity: 15,
  unit: 'box',
  flags: ['quantity_sounds_alike'],
  soundsLike: 50,
  candidates: [
    {
      variantId: TILES,
      title: 'Grey floor tile',
      brand: 'Kajaria',
      sku: 'SKU-1',
      productSlug: 'grey-floor-tile',
      offer: { pricePaise: '100000', unit: 'BOX' },
      unitDiffers: false,
    },
  ],
};
const isLine = (state: unknown): state is LineState =>
  typeof state === 'object' && state !== null && 'line' in state;
/** Shows the line as the person's last press left it. */
const after = (change: (state: LineState) => LineState, pending = false) => {
  hooks.state = (initial) => (isLine(initial) ? change(initial) : initial);
  hooks.pending = pending;
};

describe('the boxes while asking', () => {
  it('are not sent twice while the orders are read, with the recorder beside the question', () => {
    // Arrange
    after((state) => state, true);

    // Act
    const html = renderToStaticMarkup(
      <SupportAsk audio={{ enabled: true, maxKb: 512 }} maxChars={100} />,
    );

    // Assert
    expect(html).toContain(`>${en.asking}<`);
    expect(html).toContain(`>${en.record}<`);
  });
});

describe('a support answer’s edges', () => {
  const answer = (over: Partial<NonNullable<AnswerState>>): NonNullable<AnswerState> => ({
    points: null,
    reason: null,
    records: [],
    asOf: null,
    handoffOrderId: null,
    ...over,
  });

  it('says "not just now" when there is neither an answer nor a reason', () => {
    const html = renderToStaticMarkup(<SupportAnswerView state={answer({})} locale="en" />);
    expect(html).toContain(en.answerNotNow);
    expect(html).not.toContain('Your recent orders');
  });

  it('names a payment cited without a time, and lists orders without an as-of time', () => {
    // Arrange
    const state = answer({
      points: [
        {
          text: 'Order 1 is paid.',
          cites: [
            {
              key: 'f1',
              text: 'Paid.',
              stale: false,
              source: { kind: 'payment', id: CHECKOUT, label: 'Kaveri Supplies', at: null },
            },
          ],
        },
      ],
      records: [
        {
          id: ORDER,
          kind: 'marketplace',
          checkoutId: CHECKOUT,
          label: 'Kaveri Supplies',
          status: 'paid',
          at: '2026-11-18T10:00:00.000Z',
          stale: false,
        },
      ],
    });

    // Act
    const html = renderToStaticMarkup(<SupportAnswerView state={state} locale="en" />);

    // Assert
    expect(html).toContain('Payment, Kaveri Supplies, </a>');
    expect(html).toContain('Your recent orders');
    expect(html).not.toContain('As read at');
    expect(html).not.toContain('May be out of date');
  });
});

describe('what core-api sends, read without trusting it', () => {
  it('fills what a draft leaves out, and drops a price that is no figure', () => {
    // Act
    const read = readDraft({
      draft: {
        lines: [
          {
            words: 'tile adhesive',
            candidates: [{ ...LINE.candidates[0], offer: { pricePaise: 'free', unit: 'BAG' } }],
          },
        ],
      },
      meta: { callId: CALL },
    });

    // Assert
    expect(read.draft).toEqual({
      lines: [
        {
          lineNo: 1,
          words: 'tile adhesive',
          quantity: null,
          unit: null,
          flags: [],
          soundsLike: null,
          candidates: [{ ...LINE.candidates[0], offer: null }],
        },
      ],
      intents: [],
      dropped: 0,
    });
  });

  it('refuses a line’s form without its call or its words', () => {
    expect(readLineForm(new FormData())).toBeNull();
    const words = new FormData();
    words.set('callId', CALL);
    expect(readLineForm(words)).toBeNull();
  });

  it('reads an answer with its missing parts empty, and a citation without a source as none', () => {
    // Act
    const read = readAnswer({
      answer: {
        points: [{ text: 'x', cites: [null, 'nope', { key: 'f1' }, { key: 'f2', source: 'x' }] }],
      },
      handoff: { orderId: 'ord_elsewhere' },
    });
    const none = readAnswer({ answer: null });

    // Assert
    expect(read).toEqual({
      points: [{ text: 'x', cites: [] }],
      reason: null,
      records: [],
      asOf: null,
      handoffOrderId: null,
    });
    expect(none.reason).toBe('failed');
  });

  it('links a payment that is no checkout nowhere, and a shop order’s request to the plain form', () => {
    // Arrange
    const payment = {
      key: 'f1',
      text: 'Paid.',
      stale: false,
      source: { kind: 'payment', id: 'pay_1', label: 'x', at: null },
    };
    const record = {
      id: ORDER,
      kind: 'marketplace',
      checkoutId: CHECKOUT,
      label: 'x',
      status: 'paid',
      at: '2026-11-18T10:00:00.000Z',
      stale: false,
    };

    // Act and assert
    expect(citeHref(payment, [record])).toBeNull();
    expect(citeHref({ ...payment, source: { ...payment.source, id: null } }, [])).toBeNull();
    expect(handoffHref({ handoffOrderId: ORDER, records: [record] })).toBe('/account/support/new');
    expect(lineStateOf({ ...LINE, candidates: [] }).chosen).toBeNull();
  });
});
