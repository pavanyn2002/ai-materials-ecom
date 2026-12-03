// The WhatsApp flows' steps (docs/design/whatsapp-onboarding.md §3.2): entry words and commands,
// each flow's questions and branches, validation, choices by tap, title or number, and the masking
// of PAN and GSTIN answers (W4). Pure: no database.
import { describe, expect, it } from 'vitest';
import { MAX_OPTION_TITLE, MAX_SESSION_OPTIONS } from '../src/providers';
import {
  advance,
  asText,
  commandOf,
  entryOf,
  flowKindsOf,
  maskedNumber,
  menu,
  prompt,
  start,
  type FlowContext,
  type FlowInput,
  type FlowState,
} from '../src/whatsapp-flows';

const CTX: FlowContext = {
  brand: 'Brand',
  // Every flow (a single product's own are below, editions.md E-D9).
  edition: 'combined',
  services: [
    { code: 'tiling', name: 'Tiling' },
    { code: 'painting', name: 'Painting and waterproofing for homes and offices' },
  ],
  trades: [
    { code: 'tiling', name: 'Tiling' },
    { code: 'plumbing', name: 'Plumbing' },
  ],
};
const say = (text: string): FlowInput => ({ text });
const tap = (replyId: string): FlowInput => ({ text: '', replyId });

/** Runs answers through a flow from its start, returning each step and the last advance. */
function run(kind: FlowState['kind'], inputs: FlowInput[], ctx = CTX) {
  let state = start(kind, ctx).state;
  const steps = [state.step];
  let last = undefined as ReturnType<typeof advance> | undefined;
  for (const input of inputs) {
    last = advance(state, input, ctx);
    state = last.state;
    steps.push(state.step);
  }
  return { state, steps, last: last! };
}

describe('entry and commands', () => {
  it('starts flows on whole entry words and menu taps only', () => {
    const entry = (input: FlowInput) => entryOf(input, 'combined');
    expect(entry(say('Enquiry'))).toBe('enquiry');
    expect(entry(say('  get a QUOTE! '))).toBe('enquiry');
    expect(entry(say('VENDOR'))).toBe('vendor');
    expect(entry(say('sell'))).toBe('seller');
    expect(entry(say('Trade account'))).toBe('trade');
    expect(entry(say('menu'))).toBe('menu');
    expect(entry(tap('start:seller'))).toBe('seller');
    expect(entry(tap('start:nothing'))).toBeNull();
    // A plain message goes to presales as before (Q1).
    expect(entry(say('Hi, I need a quote for my kitchen'))).toBeNull();
    expect(entry(say('hi'))).toBeNull();
  });

  it("offers each edition's own sign-ups only (editions.md E-D9), the enquiry in every one", () => {
    expect(flowKindsOf('combined')).toEqual(['enquiry', 'vendor', 'seller', 'trade']);
    expect(flowKindsOf('materials')).toEqual(['enquiry', 'seller', 'trade']);
    expect(flowKindsOf('projects')).toEqual(['enquiry', 'vendor']);
    const ids = (edition: 'materials' | 'projects') =>
      menu({ ...CTX, edition }).options?.map((o) => o.id);
    expect(ids('materials')).toEqual(['start:enquiry', 'start:seller', 'start:trade', 'human']);
    expect(ids('projects')).toEqual(['start:enquiry', 'start:vendor', 'human']);
    // A quote is for work: a materials shop's enquiry asks about materials instead.
    const enquiryTitle = (edition: 'combined' | 'materials' | 'projects') =>
      menu({ ...CTX, edition }).options?.[0]?.title;
    expect(enquiryTitle('materials')).toBe('Ask about materials');
    expect(enquiryTitle('projects')).toBe('Get a quote');
    expect(enquiryTitle('combined')).toBe('Get a quote');
    // Another product's sign-up, by word or an old menu's button, shows the menu instead.
    expect(entryOf(say('VENDOR'), 'materials')).toBe('menu');
    expect(entryOf(tap('start:vendor'), 'materials')).toBe('menu');
    expect(entryOf(say('sell'), 'projects')).toBe('menu');
    expect(entryOf(say('Trade account'), 'projects')).toBe('menu');
    expect(entryOf(tap('start:trade'), 'projects')).toBe('menu');
    expect(entryOf(say('seller'), 'materials')).toBe('seller');
    expect(entryOf(say('vendor'), 'projects')).toBe('vendor');
    expect(entryOf(say('enquiry'), 'projects')).toBe('enquiry');
    expect(entryOf(say('hi'), 'projects')).toBeNull();
  });

  it('knows stop, a person and the menu at any step', () => {
    expect(commandOf(say('STOP'))).toBe('stop');
    expect(commandOf(say('cancel.'))).toBe('stop');
    expect(commandOf(say('Agent'))).toBe('human');
    expect(commandOf(tap('human'))).toBe('human');
    expect(commandOf(say('menu'))).toBe('menu');
    expect(commandOf(say('stop the leak in my bathroom'))).toBeNull();
  });

  it('offers a menu within WhatsApp’s limits, and every list does too', () => {
    const shown = menu(CTX);
    expect(shown.options?.map((o) => o.id)).toEqual([
      'start:enquiry',
      'start:vendor',
      'start:seller',
      'start:trade',
      'human',
    ]);
    const many: FlowContext = {
      ...CTX,
      services: Array.from({ length: 15 }, (_, i) => ({ code: `s${i}`, name: `Service ${i}` })),
      trades: Array.from({ length: 15 }, (_, i) => ({ code: `t${i}`, name: `Trade ${i}` })),
    };
    const state = start('vendor', many).state;
    for (const step of ['service', 'trade', 'business_type', 'budget'] as const) {
      const options = prompt(step, state, many).options ?? [];
      expect(options.length).toBeLessThanOrEqual(MAX_SESSION_OPTIONS);
      expect(options.every((o) => o.title.length <= MAX_OPTION_TITLE)).toBe(true);
    }
    expect(prompt('service', state, CTX).options?.[1]?.title).toBe('Painting and waterproof…');
    expect(asText({ text: 'Pick', options: [{ id: 'a', title: 'A' }] })).toBe('Pick\n• A');
  });
});

describe('the enquiry', () => {
  it('asks service, property type, pincode and budget, then finishes', () => {
    const { steps, last } = run('enquiry', [
      tap('svc:tiling'),
      say('Independent house'),
      say('560 038'),
      say('3'),
    ]);
    expect(steps).toEqual(['service', 'property_type', 'pincode', 'budget', 'budget']);
    expect(last.done).toBe(true);
    expect(last.state.answers).toEqual({
      serviceCode: 'tiling',
      propertyType: 'independent_house',
      pincode: '560038',
      budgetBand: '3l_7l',
    });
  });

  it('takes "something else", and repeats a question it cannot read', () => {
    let { state } = start('enquiry', CTX);
    const other = advance(state, tap('svc:other'), CTX);
    expect(other.state.answers.serviceCode).toBeNull();
    state = other.state;
    const wrong = advance(state, say('a big one'), CTX);
    expect(wrong.state.step).toBe('property_type');
    expect(wrong.reply.text).toMatch(/^Please choose one of the options\./);
    state = advance(state, tap('pt:villa'), CTX).state;
    const pin = advance(state, say('012345'), CTX);
    expect(pin.reply.text).toMatch(/six-digit PIN code/);
    expect(
      advance(state, { text: '', media: { ref: 'm', contentType: 'image/png' } }, CTX).reply.text,
    ).toMatch(/photos come at the last step/);
  });
});

describe('applications', () => {
  it('reads a registered vendor’s PAN from its GSTIN and masks both for the inbox', () => {
    const { state, steps, last } = run('vendor', [
      say('Ravi  Tiling Works'),
      tap('bt:proprietorship'),
      tap('same'),
      tap('gst:registered'),
      say('29abcpe1234f1z5'),
      tap('tr:tiling'),
      say('560038, 560008 and 560038; 999'),
      { text: '', media: { ref: 'wamid.media.1', contentType: 'image/jpeg' } },
      tap('docs:done'),
    ]);
    expect(steps).toEqual([
      'business_name',
      'business_type',
      'legal_name',
      'gst',
      'gstin',
      'trade',
      'pincodes',
      'documents',
      'documents',
      'documents',
    ]);
    expect(last.done).toBe(true);
    expect(state.answers).toMatchObject({
      businessName: 'Ravi Tiling Works',
      businessType: 'proprietorship',
      gstClassification: 'registered',
      trades: ['tiling'],
      servicePincodes: ['560038', '560008'],
      documents: [{ ref: 'wamid.media.1', contentType: 'image/jpeg' }],
    });
    expect(state.secrets).toEqual({
      legalName: 'Ravi Tiling Works',
      gstin: '29ABCPE1234F1Z5',
      pan: 'ABCPE1234F',
    });
    // W4: the answers are not the inbox's to keep.
    const gstin = advance({ ...state, step: 'gstin' }, say('29ABCPE1234F1Z5'), CTX);
    expect(gstin.stored).toBe('[GSTIN ending F1Z5]');
    expect(JSON.stringify(gstin.state.answers)).not.toContain('ABCPE');
  });

  it('asks an unregistered vendor for the PAN, and leaves the trade to the app without a list', () => {
    const noTrades = { ...CTX, trades: [] };
    const { state, steps } = run(
      'vendor',
      [
        say('Suresh Plumbing'),
        say('Individual'),
        say('Suresh Kumar'),
        tap('gst:unregistered'),
        say('ABCDE12'),
        say('bcdps 4321 k'),
        say('560038'),
      ],
      noTrades,
    );
    expect(steps.slice(4)).toEqual(['pan', 'pan', 'pincodes', 'documents']);
    expect(state.secrets).toEqual({ legalName: 'Suresh Kumar', pan: 'BCDPS4321K' });
    expect(state.answers.gstClassification).toBe('unregistered');
    const bad = advance({ ...state, step: 'pan' }, say('nope'), noTrades);
    expect(bad.stored).toBe('[PAN ending NOPE]');
    expect(maskedNumber('PAN', 'AB')).toBe('[PAN]');
  });

  it('never asks a seller about GST, and offers trade buyers only firms and their professions', () => {
    const seller = run('seller', [
      say('Bharath Tiles'),
      tap('bt:private_limited'),
      say('Bharath Tiles Pvt Ltd'),
    ]);
    expect(seller.state.step).toBe('gstin');
    expect(seller.state.answers.gstClassification).toBe('registered');
    const sellerDone = advance(seller.state, say('29AAACB1234C1Z5'), CTX);
    expect(sellerDone.state.step).toBe('documents');

    const trade = start('trade', CTX).state;
    expect(prompt('business_type', trade, CTX).options?.map((o) => o.id)).toEqual([
      'bt:proprietorship',
      'bt:partnership',
      'bt:private_limited',
      'bt:public_limited',
      'bt:llp',
    ]);
    const firm = run('trade', [
      say('Studio Nine'),
      tap('bt:llp'),
      tap('same'),
      tap('gst:unregistered'),
      say('AAAFS1234Q'),
      tap('pf:architect'),
    ]);
    expect(firm.state.step).toBe('documents');
    expect(firm.state.answers.profession).toBe('architect');
  });

  it('keeps at most four documents of the allowed types', () => {
    let state: FlowState = { kind: 'seller', step: 'documents', answers: {}, secrets: {} };
    const pdf = (ref: string): FlowInput => ({
      text: '',
      media: { ref, contentType: 'application/pdf' },
    });
    const refused = advance(
      state,
      { text: '', media: { ref: 'v', contentType: 'video/mp4' } },
      CTX,
    );
    expect(refused.reply.text).toMatch(/JPEG or PNG/);
    expect(refused.state.answers.documents).toBeUndefined();
    for (const ref of ['a', 'b', 'c']) {
      const got = advance(state, pdf(ref), CTX);
      expect(got.done).toBe(false);
      state = got.state;
    }
    expect(advance(state, say('what next?'), CTX).reply.text).toMatch(/tap Done/);
    const fourth = advance(state, pdf('d'), CTX);
    expect(fourth.done).toBe(true);
    expect(fourth.state.answers.documents).toHaveLength(4);
    expect(advance(state, say('skip'), CTX).done).toBe(true);
  });

  it('refuses names that are too short or too long', () => {
    const state = start('vendor', CTX).state;
    expect(advance(state, say('A'), CTX).reply.text).toMatch(/2 to 120/);
    const named = advance(state, say('Ravi'), CTX).state;
    const typed = advance(named, tap('bt:individual'), CTX).state;
    expect(advance(typed, say('x'.repeat(201)), CTX).reply.text).toMatch(/2 to 200/);
  });
});
