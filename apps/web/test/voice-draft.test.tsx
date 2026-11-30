// A voice order's draft as first shown (docs/design/voice-support.md §2; plan TD-25): the lines
// drafted from the words, with nothing matched said so, and the box with or without the recorder.
// The words, a recording, a drafted line's form and support answers are in voice.test.tsx.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { tradeVoice } from '../src/i18n/messages/trade-voice';
import {
  lineStateOf,
  needsTick,
  readDraft,
  type DraftState,
  type VoiceLine,
} from '../src/lib/account/voice';

vi.mock('../src/app/actions/voice', () => ({
  transcribeVoice: async () => undefined,
  draftVoiceOrder: async () => undefined,
  voiceLineAction: async (previous: unknown) => previous,
  askSupport: async () => undefined,
}));

const { VoiceDraft, VoiceDraftView } = await import('../src/components/account/voice-draft');

const LANGUAGES = ['en', 'hi', 'kn'] as const;
const CALL = 'aic_01M4T0000000000000000000C1';
const TILES = 'var_01M4T0000000000000000000V1';
const ADHESIVE = 'var_01M4T0000000000000000000V2';

const candidate = (variantId: string, title: string, over: Record<string, unknown> = {}) => ({
  variantId,
  title,
  brand: 'Kajaria',
  sku: 'SKU-1',
  productSlug: 'grey-floor-tile',
  offer: { pricePaise: '100000', unit: 'BOX' },
  unitDiffers: false,
  ...over,
});
const LINE: VoiceLine = {
  lineNo: 1,
  words: 'grey floor tile',
  quantity: 15,
  unit: 'box',
  flags: ['quantity_sounds_alike'],
  soundsLike: 50,
  candidates: [candidate(TILES, 'Grey floor tile'), candidate(ADHESIVE, 'Tile adhesive 20kg')],
};
const DRAFT = {
  draft: {
    lines: [
      LINE,
      {
        ...LINE,
        lineNo: 2,
        words: 'river sand',
        quantity: null,
        unit: null,
        flags: ['quantity_not_heard', 'no_match'],
        soundsLike: null,
        candidates: [],
      },
    ],
    intents: ['checkout', 'launch_rockets'],
    dropped: 1,
    language: 'en-IN',
  },
  meta: { aiGenerated: true, purpose: 'voice_order_draft', callId: CALL },
};

describe('a draft', () => {
  it('is read as core-api sent it, never trusted as shaped', () => {
    const read = readDraft(DRAFT);
    expect(read).toMatchObject({ callId: CALL, draft: { dropped: 1 } });
    expect(read.draft!.lines.map((l) => [l.words, l.quantity, l.candidates.length])).toEqual([
      ['grey floor tile', 15, 2],
      ['river sand', null, 0],
    ]);
    expect(readDraft({ draft: null, reason: 'nothing_heard' })).toEqual({
      draft: null,
      reason: 'nothing_heard',
    });
    expect(readDraft(undefined)).toEqual({ draft: null, reason: 'failed' });
    // A draft without its call, or with a candidate that is no product, is not shown as given.
    expect(readDraft({ ...DRAFT, meta: { callId: 'made-up' } })).toEqual({
      draft: null,
      reason: 'failed',
    });
    const odd = readDraft({
      ...DRAFT,
      draft: {
        ...DRAFT.draft,
        lines: [
          { ...LINE, quantity: -3, candidates: [candidate('x', 'Not a product'), 'nope'] },
          { words: '' },
          null,
        ],
      },
    });
    expect(odd.draft!.lines).toHaveLength(1);
    expect(odd.draft!.lines[0]).toMatchObject({ quantity: null, candidates: [] });
  });

  it('asks for the tick where a line is flagged, a unit differs, or the server asked', () => {
    expect(needsTick(LINE, [])).toBe(true);
    const plain = { ...LINE, flags: [] };
    expect(needsTick(plain, [])).toBe(false);
    expect(needsTick(plain, ['quantity_large'])).toBe(true);
    expect(
      needsTick({ ...plain, candidates: [candidate(TILES, 'Tile', { unitDiffers: true })] }, []),
    ).toBe(true);
    // One match is offered chosen; several are the person's choice.
    expect(lineStateOf(LINE).chosen).toBeNull();
    expect(lineStateOf({ ...LINE, candidates: [candidate(TILES, 'Tile')] }).chosen).toBe(TILES);
  });

  it('is shown labelled as AI, each line with its own Add to cart, intents as links only', () => {
    const html = renderToStaticMarkup(
      <VoiceDraftView state={readDraft(DRAFT)} source="audio" locale="en" />,
    );
    expect(html).toContain('Drafted by AI.');
    expect(html).toContain('Lines drafted from your words');
    expect(html).toContain('Left out, because you did not say them: 1.');
    expect(html).toContain('Heard 15. It sounds like 50: check which you meant.');
    expect(html).toContain('No quantity was heard. Type it.');
    expect(html).toContain('No product in the catalogue matches these words.');
    expect(html).toContain('₹1,000 per BOX, before GST');
    expect(html).toContain('I checked the product, the quantity and the unit.');
    // One form and one Add to cart per line; what was heard travels with it.
    expect(html.match(/<form/g)).toHaveLength(2);
    expect(html.match(/value="confirm"/g)).toHaveLength(2);
    expect(html).toContain(`name="callId" value="${CALL}"`);
    expect(html).toContain('name="heardQuantity" value="15"');
    expect(html).toContain('name="source" value="audio"');
    expect(html).toContain(`name="variantId" value="${TILES}"`);
    // Nothing is chosen for the person among several products.
    expect(html).not.toContain('checked=""');
    // V4: placing the order is a link to the cart; an intent the page does not know is nothing.
    expect(html).toContain('href="/cart"');
    expect(html).toContain('Place the order: review your cart and check out yourself');
    expect(html).not.toContain('launch_rockets');
  });

  it('says in words why there is no draft, in each language, and shows nothing before asking', () => {
    const none: DraftState = { draft: null, reason: 'nothing_heard' };
    for (const language of LANGUAGES) {
      const html = renderToStaticMarkup(
        <VoiceDraftView state={none} source="typed" locale={language} />,
      );
      expect(html).toContain(tradeVoice[language].reasonNothing);
      expect(html).not.toContain('<form');
    }
    expect(
      renderToStaticMarkup(<VoiceDraftView state={undefined} source="typed" locale="en" />),
    ).toBe('');
    const page = renderToStaticMarkup(
      <VoiceDraft audio={{ enabled: true, maxKb: 1024 }} maxChars={1000} />,
    );
    expect(page).toContain('Record');
    expect(page).toContain('Your recording is turned into words and not kept.');
    expect(page).toContain('name="text"');
    expect(page).toContain('name="source" value="typed"');
    const typing = renderToStaticMarkup(
      <VoiceDraft audio={{ enabled: false, maxKb: 1024 }} maxChars={1000} />,
    );
    expect(typing).not.toContain('Your recording');
  });
});
