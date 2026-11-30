// Grounded notes' pure rules (docs/design/grounded-assistance.md A1 to A5, §3.1, §3.2; TD-20): a
// note is kept only when every point cites facts it was given, writes no number they do not
// write and judges nothing; a substitute's differences are stated, a missing value said, and the
// material ones must be acknowledged; a comparison's facts name suppliers by letter.
import { describe, expect, it } from 'vitest';
import {
  comparisonFacts,
  exceptionFacts,
  groundedRules,
  OFFER_EXPLANATION_PROMPT,
  SUBSTITUTION_NOTE_PROMPT,
  substitutionRules,
} from '../src/modules/commerce';

const { checkGrounded, keyed, mockNote, NoteOutput, factValue, FORBIDDEN_IN_SUMMARIES } =
  groundedRules;
const { differencesOf, unacknowledged, substitutionFacts, rupeesOf, DEFAULT_MATERIAL } =
  substitutionRules;

const source = { kind: 'variant' as const, id: 'var_1', label: 'A tile', at: null };
const FACTS = keyed([
  { text: 'The row\'s product is "Matt tile" by "Somany"; offered now at ₹1000 per BOX.', source },
  {
    text: 'Substitute A differs in colour: the row\'s product "Grey", Substitute A "Ivory".',
    source,
  },
  { text: 'Substitute A is offered now at ₹1050 per BOX before GST, delivery in 2 days.', source },
]);
const check = (points: { text: string; cites: string[] }[], maxPoints = 6) =>
  checkGrounded({ points }, FACTS, { maxPoints });

describe('a grounded note (A2 to A4)', () => {
  it('keeps points that cite the facts given, with the facts they cite', () => {
    const checked = check([
      { text: 'Substitute A is Ivory where the row asks for Grey.', cites: ['f2'] },
      { text: 'Substitute A costs ₹1,050.00 per BOX against ₹1000.', cites: ['f1', 'f3', 'f3'] },
    ]);
    expect(checked).toMatchObject({ ok: true });
    if (!checked.ok) return;
    expect(checked.points.map((p) => p.cites.map((f) => f.key))).toEqual([['f2'], ['f1', 'f3']]);
  });

  it('rejects the whole note for a key that was not given', () => {
    expect(
      check([
        { text: 'Substitute A is Ivory.', cites: ['f2'] },
        { text: 'It is in stock.', cites: ['f9'] },
      ]),
    ).toEqual({ ok: false, why: 'unknown_citation' });
  });

  it('rejects a number its cited facts do not write, even one another fact writes', () => {
    expect(check([{ text: 'Substitute A costs ₹1050.', cites: ['f2'] }])).toEqual({
      ok: false,
      why: 'unknown_number',
    });
    expect(check([{ text: 'Substitute A costs ₹50 more.', cites: ['f1', 'f3'] }])).toEqual({
      ok: false,
      why: 'unknown_number',
    });
  });

  it('rejects figures in words, scales and percentages', () => {
    expect(check([{ text: 'It arrives in two days.', cites: ['f3'] }])).toEqual({
      ok: false,
      why: 'number_word',
    });
    expect(check([{ text: 'It is 5% more.', cites: ['f1', 'f3'] }])).toEqual({
      ok: false,
      why: 'scale_word',
    });
  });

  it.each([
    'Substitute A is equivalent to the row’s product.',
    'Substitute A is suitable for floors.',
    'We recommend Substitute A.',
    'Substitute A is a genuine Somany tile.',
    'Substitute A is certified.',
    'Substitute A is the better tile.',
    'You should choose Substitute A.',
  ])('rejects a judgment the platform cannot make: %s', (text) => {
    expect(check([{ text, cites: ['f2'] }])).toEqual({ ok: false, why: 'forbidden_claim' });
  });

  it.each([
    'Substitute A is unsuitable for floors.',
    'Substitute A is uncertified.',
    'Substitute A is non-compliant.',
    'Substitute A is the cheapest.',
    'Substitute A conforms to the standard.',
    'Go with Substitute A.',
    // A soft hyphen and a zero-width space inside the word, and full-width letters.
    'Substitute A is suit\u00adable for floors.',
    'Substitute A is equi\u200bvalent.',
    'Substitute A is ｂｅｔｔｅｒ.',
  ])('rejects a judgment negated, compared or hidden in another form: %s', (text) => {
    expect(check([{ text, cites: ['f2'] }])).toEqual({ ok: false, why: 'forbidden_claim' });
  });

  it('reads a figure in a compatibility form as the figure it shows', () => {
    // A superscript and a circled digit are digits to the reader: checked as such.
    expect(check([{ text: 'It arrives in ② days.', cites: ['f3'] }])).toMatchObject({
      ok: true,
      points: [{ text: 'It arrives in 2 days.' }],
    });
    expect(check([{ text: 'It arrives in ⑨ days.', cites: ['f3'] }])).toEqual({
      ok: false,
      why: 'unknown_number',
    });
  });

  it('sets aside a record’s own words quoted whole from a cited fact, and only those', () => {
    const facts = keyed([
      {
        text: 'Substitute A is "Double charge premium tile" by "Best Tiles"; it differs in "certification": the row\'s product "ISI certified", Substitute A not stated.',
        source,
      },
    ]);
    const on = (text: string) =>
      checkGrounded({ points: [{ text, cites: ['f1'] }] }, facts, { maxPoints: 6 });
    expect(
      on(
        'Substitute A is "Double charge premium tile" by "Best Tiles" and does not state "certification".',
      ),
    ).toMatchObject({ ok: true });
    // The same words outside the quotation are the note's own.
    expect(on('Substitute A is a premium tile.')).toEqual({ ok: false, why: 'forbidden_claim' });
    expect(on('Substitute A is double charge.')).toEqual({ ok: false, why: 'number_word' });
    // A quotation no cited fact holds is not set aside.
    expect(on('Substitute A is "certified".')).toEqual({ ok: false, why: 'forbidden_claim' });
  });

  it('writes a record’s double quotes as single ones, so its words cannot close a fact’s quotation', () => {
    expect(factValue('Grey", Substitute A "Ivory')).toBe("Grey', Substitute A 'Ivory");
    expect(factValue('“Grey”')).toBe("'Grey'");
    expect(factValue('Vitrifiedtile600x600mmglossy', 9)).toBe('Vitrified…');
  });

  it('holds an exception’s summary to no fault and no instruction as well', () => {
    const summary = (text: string) =>
      checkGrounded({ points: [{ text, cites: ['f1'] }] }, FACTS, {
        maxPoints: 6,
        forbidden: FORBIDDEN_IN_SUMMARIES,
      });
    for (const text of [
      'The supplier is at fault.',
      'Ops must cancel the order.',
      'The carrier is responsible for the delay.',
      'The order should be cancelled.',
      'The buyer needs to be called.',
      'We recommend cancelling.',
    ]) {
      expect(summary(text), text).toEqual({ ok: false, why: 'forbidden_claim' });
    }
    expect(summary('The trouble began after the order was dispatched.')).toMatchObject({
      ok: true,
    });
  });

  it('rejects an empty note and keeps at most the points allowed', () => {
    expect(check([])).toEqual({ ok: false, why: 'no_points' });
    const three = check(
      ['f1', 'f2', 'f3'].map((key) => ({ text: 'As the catalogue states.', cites: [key] })),
      2,
    );
    expect(three.ok && three.points).toHaveLength(2);
  });

  it('gives the mock a note that holds to its own facts, and cuts a long value at a word', () => {
    const input = { facts: FACTS.map(({ key, text }) => ({ key, text })), maxPoints: 2 };
    const mocked = mockNote(input);
    expect(NoteOutput.safeParse(mocked).success).toBe(true);
    expect(checkGrounded(mocked, FACTS, { maxPoints: 6 })).toMatchObject({ ok: true });
    expect(mocked.points).toHaveLength(2);
    expect(factValue('Vitrified tile 600x600 mm glossy', 20)).toBe('Vitrified tile…');
  });

  it.each([SUBSTITUTION_NOTE_PROMPT, OFFER_EXPLANATION_PROMPT])(
    'declares $purpose with a mock and a sample that hold to its schema',
    (prompt) => {
      expect(prompt.output.safeParse(prompt.mock(prompt.sample)).success).toBe(true);
      expect(prompt.render(prompt.sample)[0]).toMatchObject({ kind: 'text', label: 'facts' });
    },
  );
});

const variant = (id: string, brand: string, attributes: Record<string, unknown>) => ({
  variantId: id,
  sku: id.toUpperCase(),
  productId: `prd_${id}`,
  productSlug: id,
  title: `${brand} tile`,
  brand,
  categoryNames: ['Tiles'],
  attributes,
  attributeUnits: { coverage_per_box: 'sqft' },
  coverage: null,
  packLitres: null,
});
const offer = (pricePaise: bigint, deliveryDays: number) => ({
  offerId: 'ofr_1',
  pricePaise,
  unit: 'BOX',
  deliveryDays,
});
const POLICY = { material: DEFAULT_MATERIAL, specApproved: false };

describe('a substitute’s differences (§3.1)', () => {
  const from = variant('a', 'Somany', { size: '600x600', colour: 'Grey', coverage_per_box: 15.5 });
  const to = variant('b', 'Kajaria', { size: '600x600', finish: 'Matt', coverage_per_box: 16 });

  it('states each difference, says what a side does not state, and marks the material ones', () => {
    const found = differencesOf(from, to, offer(100_000n, 3), offer(105_050n, 2), POLICY);
    expect(found).toEqual([
      {
        key: 'brand',
        kind: 'brand',
        label: 'brand',
        from: 'Somany',
        to: 'Kajaria',
        material: true,
      },
      {
        key: 'attribute:colour',
        kind: 'attribute',
        label: 'colour',
        from: 'Grey',
        to: null,
        material: true,
      },
      {
        key: 'attribute:coverage_per_box',
        kind: 'pack',
        label: 'coverage per box',
        from: '15.5 sqft',
        to: '16 sqft',
        material: true,
      },
      {
        key: 'attribute:finish',
        kind: 'attribute',
        label: 'finish',
        from: null,
        to: 'Matt',
        material: true,
      },
      {
        key: 'price',
        kind: 'price',
        label: 'price before GST',
        from: '₹1000',
        to: '₹1050.50',
        material: false,
      },
      {
        key: 'delivery',
        kind: 'delivery',
        label: 'delivery',
        from: '3 days',
        to: '2 days',
        material: false,
      },
    ]);
  });

  it('asks for every material difference to be acknowledged, and the price when a business says so', () => {
    const found = differencesOf(from, to, offer(100_000n, 3), offer(105_000n, 3), POLICY);
    expect(unacknowledged(found, ['brand', 'attribute:colour']).map((d) => d.key)).toEqual([
      'attribute:coverage_per_box',
      'attribute:finish',
    ]);
    expect(
      unacknowledged(found, [
        'brand',
        'attribute:colour',
        'attribute:coverage_per_box',
        'attribute:finish',
      ]),
    ).toEqual([]);
    const strict = differencesOf(from, to, offer(100_000n, 3), offer(105_000n, 3), {
      material: ['price'],
      specApproved: true,
    });
    expect(unacknowledged(strict, []).map((d) => d.key)).toEqual(['price']);
    expect(strict.at(-1)).toMatchObject({ key: 'spec_approval', material: false });
  });

  it('shows a product with no offer here as not offered, and an approved specification as a difference', () => {
    const found = differencesOf(from, from, null, offer(100_000n, 2), {
      material: DEFAULT_MATERIAL,
      specApproved: true,
    });
    expect(found.map((d) => [d.key, d.from, d.to, d.material])).toEqual([
      ['price', null, '₹1000', false],
      ['delivery', null, '2 days', false],
      ['spec_approval', 'approved', null, true],
    ]);
    expect(rupeesOf(5n)).toBe('₹0.05');
  });

  it('writes facts with no id in them, each difference its own fact, the mock’s note grounded', () => {
    const differences = differencesOf(from, to, offer(100_000n, 3), offer(105_000n, 2), POLICY);
    const facts = substitutionFacts(
      { variant: from, offer: offer(100_000n, 3), specApprovalId: 'spe_1' },
      [{ variant: to, offer: offer(105_000n, 2), differences }],
      { quantity: 4, city: 'Bengaluru', at: new Date('2026-11-18T06:00:00Z'), rowNo: 1 },
    );
    expect(facts.map((f) => f.key)).toEqual(facts.map((_, i) => `f${i + 1}`));
    expect(facts.some((f) => /prd_|ofr_|spe_|var_/.test(f.text))).toBe(false);
    expect(facts.map((f) => f.source.kind)).toEqual([
      'offer',
      'spec_approval',
      'offer',
      ...differences.map(() => 'variant'),
      'assumption',
    ]);
    expect(facts[3]!.text).toBe(
      'Substitute A differs in "brand": the row\'s product "Somany", Substitute A "Kajaria".',
    );
    expect(facts[4]!.text).toContain('Substitute A not stated');
    const mocked = mockNote({ facts, maxPoints: 12 });
    expect(checkGrounded(mocked, facts, { maxPoints: 12 })).toMatchObject({ ok: true });
  });
});

describe('a comparison’s facts (§3.2)', () => {
  const bid = (id: string, seller: string, validUntil: string) => ({
    id,
    rfqId: 'rfq_1',
    sellerOrgId: seller,
    status: 'submitted' as const,
    validUntil: new Date(validUntil),
    note: 'call 98450 12345',
    lines: [],
    version: 2,
    createdAt: new Date('2026-11-09T05:00:00Z'),
    updatedAt: new Date('2026-11-10T05:00:00Z'),
  });
  const option = (
    b: ReturnType<typeof bid>,
    price: string,
    more: Record<string, unknown> = {},
  ) => ({
    bid: b,
    answer: {
      lineNo: 1,
      offerId: 'ofr_1',
      variantId: 'var_1',
      unitPricePaise: price,
      deliveryBy: '2026-11-20',
    },
    taxablePaise: 4_000_000n,
    gstPaise: 720_000n,
    levyPaise: 0n,
    goodsPaise: 4_720_000n,
    originCity: 'Bengaluru',
    availability: 'in_stock' as const,
    stockFreshness: 'stale' as const,
    problems: [],
    expired: false,
    choosable: true,
    ...more,
  });
  const line = (lineNo: number) => ({
    rfqId: 'rfq_1',
    lineNo,
    variantId: 'var_1',
    categoryId: 'cat_1',
    description: 'Matt floor tile 600x600',
    quantity: 40,
    unit: 'box',
  });
  const now = new Date('2026-11-18T06:00:00Z');
  const names = new Map([
    ['org_a', 'Sri Tiles'],
    ['org_b', 'Kaveri Traders'],
  ]);

  it('names suppliers by letter, dates each bid, says who did not answer and what is left out', () => {
    const a = bid('bid_a', 'org_a', '2026-11-25T00:00:00Z');
    const b = bid('bid_b', 'org_b', '2026-11-12T00:00:00Z');
    const facts = comparisonFacts(
      { id: 'rfq_1' },
      {
        lines: [
          {
            line: line(1),
            sources: [],
            options: [
              option(a, '100000'),
              option(b, '95000', { expired: true, choosable: false, problems: ['out_of_stock'] }),
            ],
          },
          { line: line(2), sources: [], options: [option(a, '100000')] },
          { line: line(3), sources: [], options: [] },
        ],
      } as never,
      names,
      now,
    );
    const text = facts.map((f) => f.text);
    expect(text[0]).toBe('Line 1 asks for 40 box of "Matt floor tile 600x600".');
    expect(text[1]).toBe(
      'Line 1, Supplier A (bid version 2, last changed 2026-11-10): ₹1000 per box before GST; ₹47200 for the line with GST; delivery by 2026-11-20; the bid stands until 2026-11-25; ships from "Bengaluru"; in stock for the quantity; the stock count is old; it can be chosen.',
    );
    expect(text[2]).toContain('Supplier B');
    expect(text[2]).toContain('the bid expired on 2026-11-12');
    expect(text[2]).toContain('it cannot be chosen: it is out of stock');
    expect(text).toContain('Line 2 was not answered by Supplier B.');
    expect(text).toContain('Line 3 has no bid.');
    expect(text.at(-1)).toContain('Freight is not in these figures');
    // Names and ids only in the citations; a seller's note never becomes a fact.
    expect(text.join('\n')).not.toMatch(/Sri Tiles|Kaveri|org_|bid_|98450/);
    expect(facts[1]!.source).toEqual({
      kind: 'rfq_bid',
      id: 'bid_a',
      label: 'Sri Tiles',
      at: a.updatedAt,
    });
    const mocked = mockNote({ facts, maxPoints: 12 });
    expect(checkGrounded(mocked, facts, { maxPoints: 12 })).toMatchObject({ ok: true });
  });

  it('covers the first lines of a long comparison and says so; none without lines', () => {
    const a = bid('bid_a', 'org_a', '2026-11-25T00:00:00Z');
    const lines = Array.from({ length: 60 }, (_, i) => ({
      line: line(i + 1),
      sources: [],
      options: [option(a, '100000')],
    }));
    const facts = comparisonFacts({ id: 'rfq_1' }, { lines } as never, names, now);
    expect(facts.length).toBeLessThanOrEqual(80);
    expect(facts.at(-2)!.text).toBe(
      'Only the first 39 lines are covered here; the comparison shows them all.',
    );
    expect(comparisonFacts({ id: 'rfq_1' }, { lines: [] }, names, now)).toEqual([]);
  });
});

describe('an exception’s facts (§3.5)', () => {
  it('leaves ids, people and lengths out of a history entry and writes its times as Ops read them', () => {
    const at = new Date('2026-11-17T04:35:00.000Z');
    const exception = {
      id: 'oex_01HZZZZZZZZZZZZZZZZZZZZZZZ',
      kind: 'supplier_delay',
      occurrence: 1,
      source: 'board',
      status: 'open',
      since: at,
      openedAt: at,
      shipmentId: null,
      note: 'The kiln "batch" is late.',
      respondBy: at,
      respondedAt: null,
      resolveBy: at,
      escalationLevel: 0,
      escalatedAt: null,
      escalationReason: null,
      ownerId: null,
      assignedAt: null,
      nextStep: 'contact_supplier',
      nextStepDue: null,
      nextStepNote: null,
      noticeEventId: null,
      noticeFailedAt: null,
      resolvedAt: null,
      resolution: null,
      evidence: null,
    } as unknown as Parameters<typeof exceptionFacts>[0];
    const action = {
      seq: 1,
      action: 'reassigned',
      actorType: 'staff',
      actorId: 'usr_01HYYYYYYYYYYYYYYYYYYYYYYY',
      at,
      detail: {
        from: 'usr_01HYYYYYYYYYYYYYYYYYYYYYYY',
        to: 'usr_01HXXXXXXXXXXXXXXXXXXXXXXX',
        eventId: '3f2b8c1e-0000-4000-8000-000000000000',
        deliveryId: 'dlv_01HWWWWWWWWWWWWWWWWWWWWWWW',
        noteLength: 42,
        other: 'usr_01HVVVVVVVVVVVVVVVVVVVVVVV',
        dueAt: '2026-11-18T04:35:00.000Z',
        nextStep: 'contact_supplier',
        outcome: 'buyer_unavailable',
      },
    } as unknown as Parameters<typeof exceptionFacts>[2][number];
    const facts = exceptionFacts(
      exception,
      { id: 'mto_01HUUUUUUUUUUUUUUUUUUUUUUU', status: 'confirmed', promisedDate: '2026-11-16' },
      [action],
    );
    const text = facts.map((f) => f.text).join('\n');
    expect(text).not.toMatch(/usr_|oex_|mto_|dlv_|3f2b8c1e|42/);
    expect(text).toContain('due at "2026-11-18 10:05 IST"');
    expect(text).toContain('next step "contact_supplier"');
    expect(text).toContain('outcome "buyer_unavailable"');
    expect(text).toContain("The kiln 'batch' is late.");
    expect(facts.at(-1)!.text).toMatch(/^2026-11-17 10:05 IST: reassigned by staff; /);
  });
});
