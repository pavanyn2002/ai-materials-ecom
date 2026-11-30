// Voice ordering as it changes on the page (docs/design/voice-support.md §2; plan TD-25): the words
// heard fill the box to correct, a drafted line shows what came of the person's own "Add to cart",
// and the boxes are not sent twice while the lines are drafted. The recorder and support answers
// are in voice-states.test.tsx; voice.test.tsx has the first render of each.
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeVoice } from '../src/i18n/messages/trade-voice';
import { type DraftState, type LineState, type VoiceLine } from '../src/lib/account/voice';
import { current, elements, mount } from './shallow';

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
const { VoiceDraft, VoiceDraftView } = await import('../src/components/account/voice-draft');
const { SupportAsk } = await import('../src/components/account/support-ask');

const en = tradeVoice.en;
const CALL = 'aic_01M4T0000000000000000000C1';
const TILES = 'var_01M4T0000000000000000000V1';
const ADHESIVE = 'var_01M4T0000000000000000000V2';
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

/** Records and stops, as the person does. */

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

describe('the words heard', () => {
  const recorderIn = (tree: unknown) => elements(tree).find((el) => el.type === VoiceRecorder)!;
  const valueOf = (tree: unknown, name: string) =>
    elements(tree).find((el) => el.props.name === name)!.props.value;

  it('fill the order’s box, cut to its length, and mark the order as said', () => {
    // Arrange
    const page = mount(VoiceDraft, { audio: { enabled: true, maxKb: 512 }, maxChars: 10 });
    const before = page.view();
    const heard = recorderIn(before).props;

    // Act
    (heard.onHeard as (text: string) => void)(SPOKEN);
    const after = page.view();

    // Assert
    expect(heard).toMatchObject({ maxKb: 512, next: '/account/voice' });
    expect(valueOf(before, 'source')).toBe('typed');
    expect(valueOf(after, 'text')).toBe('ten bags o');
    expect(valueOf(after, 'source')).toBe('audio');
    expect(elements(after).find((el) => el.type === VoiceDraftView)!.props.source).toBe('audio');
  });

  it('can be corrected in the order’s box', () => {
    // Arrange
    const page = mount(VoiceDraft, { audio: { enabled: false, maxKb: 512 }, maxChars: 100 });
    const box = elements(page.view()).find((el) => el.props.name === 'text')!;

    // Act
    (box.props.onChange as (event: { target: { value: string } }) => void)({
      target: { value: 'twelve bags' },
    });

    // Assert
    expect(valueOf(page.view(), 'text')).toBe('twelve bags');
    expect(elements(page.view()).some((el) => el.type === VoiceRecorder)).toBe(false);
  });

  it('fill the question, cut to its length, and can be corrected there', () => {
    // Arrange
    const page = mount(SupportAsk, { audio: { enabled: true, maxKb: 512 }, maxChars: 12 });
    const heard = recorderIn(page.view()).props;

    // Act
    (heard.onHeard as (text: string) => void)('where is my cement order');
    const filled = valueOf(page.view(), 'question');
    const box = elements(page.view()).find((el) => el.props.name === 'question')!;
    (box.props.onChange as (event: { target: { value: string } }) => void)({
      target: { value: 'my order?' },
    });

    // Assert
    expect(heard).toMatchObject({ maxKb: 512, next: '/account/support/ask' });
    expect(filled).toBe('where is my ');
    expect(valueOf(page.view(), 'question')).toBe('my order?');
  });
});

// --- A drafted line after the person pressed one of its buttons ----------------------------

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
const drafted = (lines: VoiceLine[], over: Partial<{ intents: string[]; dropped: number }> = {}) =>
  ({
    draft: { lines, intents: [], dropped: 0, ...over },
    callId: CALL,
  }) satisfies DraftState;
const isLine = (state: unknown): state is LineState =>
  typeof state === 'object' && state !== null && 'line' in state;
/** Shows the line as the person's last press left it. */
const after = (change: (state: LineState) => LineState, pending = false) => {
  hooks.state = (initial) => (isLine(initial) ? change(initial) : initial);
  hooks.pending = pending;
};
const page = (state: DraftState) =>
  renderToStaticMarkup(<VoiceDraftView state={state} source="audio" locale="en" />);

describe('a drafted line', () => {
  it('says it is in the cart, with the way to the cart, once added', () => {
    // Arrange
    after((state) => ({ ...state, confirmed: { quantity: 15, unit: 'box' } }));

    // Act
    const html = page(drafted([LINE]));

    // Assert
    expect(html).toContain('data-slot="voice-added"');
    expect(html).toContain('In your cart now: 15.');
    expect(html).toContain('See your cart');
    expect(html).toContain('href="/cart"');
    expect(html).not.toContain('role="alert"');
  });

  it('says what to check when core-api asked, keeping the product chosen and the tick', () => {
    // Arrange: a line with nothing flagged and two products, refused for checks the page did not
    // foresee after the person chose the first and ticked.
    const adhesive = { ...LINE.candidates[0]!, variantId: ADHESIVE, title: 'Tile adhesive' };
    const plain = { ...LINE, flags: [], candidates: [...LINE.candidates, adhesive] };
    after((state) => ({
      ...state,
      chosen: TILES,
      ticked: true,
      problem: {
        code: 'VOICE_LINE_UNCHECKED',
        checks: ['quantity_large', 'unit_differs', 'something_new'],
      },
    }));

    // Act
    const html = page(drafted([plain]));

    // Assert
    expect(html).toContain(
      `${en.errUnchecked} Check before adding: ${en.checkLarge}, ${en.checkUnit}.`,
    );
    expect(html).toContain('name="checked" checked=""');
    expect(html).toContain(`checked="" value="${TILES}"`);
    expect(html).toContain(`name="variantId" value="${ADHESIVE}"`);
    expect(html).not.toContain('data-slot="voice-flags"');
  });

  it('says a refusal with no checks in its own words only', () => {
    // Arrange
    after((state) => ({ ...state, problem: { code: 'OUT_OF_STOCK', checks: [] } }));

    // Act
    const html = page(drafted([LINE]));

    // Assert
    expect(html).toContain('data-slot="voice-problem"');
    expect(html).toContain(en.errQuantity);
    expect(html).not.toContain('Check before adding');
  });

  it('stops saying the figure sounds like another once the person has changed it', () => {
    // Arrange
    after((state) => ({ ...state, line: { ...state.line, quantity: 20 } }));

    // Act
    const html = page(drafted([LINE]));

    // Assert
    expect(html).not.toContain('It sounds like 50');
    expect(html).toContain('name="quantity" value="20"');
    // What was heard still travels with the line.
    expect(html).toContain('name="heardQuantity" value="15"');
  });

  it('is not pressed twice while adding', () => {
    // Arrange
    after((state) => state, true);

    // Act
    const html = page(drafted([LINE]));

    // Assert
    expect(html).toContain(`>${en.confirming}<`);
    expect(html.match(/disabled=""/g)).toHaveLength(2);
  });
});

describe('a drafted line as first shown', () => {
  it('marks a figure not clear, and says nothing of a flag it has no words for', () => {
    // Arrange
    const lines = [
      { ...LINE, flags: ['quantity_unclear'] },
      { ...LINE, lineNo: 2, flags: ['a_flag_from_later'], unit: null, quantity: null },
    ];

    // Act
    const html = page(drafted(lines));

    // Assert
    expect(html).toContain('name="unclear" value="1"');
    expect(html).toContain(en.flagUnclear);
    expect(html).toContain('name="unclear" value=""');
    expect(html.match(/data-slot="voice-flags"/g)).toHaveLength(1);
    expect(html).not.toContain('a_flag_from_later');
    // Nothing dropped and nothing else asked for: neither is mentioned.
    expect(html).not.toContain('Left out');
    expect(html).not.toContain('data-slot="voice-intents"');
  });

  it('says a product not on sale here, and a unit sold otherwise only when both units are known', () => {
    // Arrange
    const base = LINE.candidates[0]!;
    const line = (unit: string | null, candidate: Partial<typeof base>): VoiceLine => ({
      ...LINE,
      flags: [],
      unit,
      candidates: [{ ...base, ...candidate }],
    });
    const lines = [
      { ...line('box', { offer: null }), lineNo: 1 },
      { ...line('bag', { unitDiffers: true }), lineNo: 2 },
      { ...line(null, { unitDiffers: true }), lineNo: 3 },
      { ...line('bag', { unitDiffers: true, offer: null }), lineNo: 4 },
    ];

    // Act
    const html = page(drafted(lines));

    // Assert
    expect(html.match(new RegExp(en.candidateNoOffer, 'g'))).toHaveLength(2);
    expect(html.match(/Sold per BOX, not per bag: check the quantity\./g)).toHaveLength(1);
    expect(html).not.toContain('not per box');
    // One product is offered chosen, and a line without one cannot be added.
    expect(html.match(/checked=""/g)).toHaveLength(4);
  });

  it('cannot be added without a product to add', () => {
    // Act
    const html = page(drafted([{ ...LINE, flags: [], candidates: [] }]));

    // Assert
    expect(html).toMatch(/value="confirm"[^>]*disabled=""/);
    expect(html).not.toContain('name="checked"');
  });
});

describe('the boxes while asking', () => {
  it('are not sent twice while the lines are drafted', () => {
    // Arrange
    after((state) => state, true);

    // Act
    const html = renderToStaticMarkup(
      <VoiceDraft audio={{ enabled: false, maxKb: 512 }} maxChars={100} />,
    );

    // Assert
    expect(html).toContain(`>${en.drafting}<`);
    expect(html).toContain('disabled=""');
  });
});
