// The WhatsApp flows' questions and answers (docs/design/whatsapp-onboarding.md §3.2): pure, so
// every step and branch is tested without a database. bot.ts keeps the state and sends the replies.
// Nothing here takes consent or a declaration (W1); PAN and GSTIN answers are masked for the inbox.
// Each edition offers its own sign-ups only (editions.md E-D9, as Identity's kinds of business).
import {
  DEFAULT_EDITION,
  partOn,
  productOn,
  type Edition,
  type EditionPart,
} from '@platform/kernel';
import type { FlowKind } from './db/schema';
import { MAX_OPTION_TITLE, type SessionOption } from './providers';

export type Step =
  | 'service'
  | 'property_type'
  | 'pincode'
  | 'budget'
  | 'business_name'
  | 'business_type'
  | 'legal_name'
  | 'gst'
  | 'gstin'
  | 'pan'
  | 'trade'
  | 'pincodes'
  | 'profession'
  | 'documents';

/** A message to send: its text and, for a choice, its buttons or list. */
export interface Prompt {
  text: string;
  options?: SessionOption[] | undefined;
}

/** A service or trade as core-api lists it. */
export interface Choice {
  code: string;
  name: string;
}

export interface FlowContext {
  brand: string;
  services: readonly Choice[];
  trades: readonly Choice[];
  /** The deployment's edition (editions.md §4.3): its flows only. Unset: the default edition. */
  edition?: Edition | undefined;
}

/** What the customer sent: text, a tapped choice, or a photo or document. */
export interface FlowInput {
  text: string;
  /**
   * TC-05 (messaging-consent.md MC4): the consent keyword the whole message is, if any. A stop
   * word ends an open flow as STOP does; without an open flow neither word starts the menu.
   */
  keyword?: 'stop' | 'start' | null | undefined;
  replyId?: string | undefined;
  media?: { ref: string; contentType: string } | undefined;
}

export interface FlowDocument {
  ref: string;
  contentType: string;
}

/** Answers that are not personal data beyond the business's own (erased when the flow ends). */
export interface Answers {
  serviceCode?: string | null;
  propertyType?: (typeof PROPERTY_TYPES)[number][0];
  pincode?: string;
  budgetBand?: (typeof BUDGET_BANDS)[number][0];
  businessName?: string;
  businessType?: (typeof BUSINESS_TYPES)[number][0];
  gstClassification?: 'registered' | 'unregistered';
  trades?: string[];
  servicePincodes?: string[];
  profession?: (typeof PROFESSIONS)[number][0];
  documents?: FlowDocument[];
}

/** Sealed on the flow (W4). */
export interface Secrets {
  legalName?: string;
  pan?: string;
  gstin?: string;
}

export interface FlowState {
  kind: FlowKind;
  step: Step;
  answers: Answers;
  secrets: Secrets;
}

export interface Advance {
  state: FlowState;
  /** The flow has every answer: the enquiry completes, an application is handed over. */
  done: boolean;
  reply: Prompt;
  /** What the inbox keeps instead of the customer's text (a PAN or GSTIN, W4). */
  stored?: string | undefined;
}

export const PROPERTY_TYPES = [
  ['apartment', 'Apartment'],
  ['independent_house', 'Independent house'],
  ['villa', 'Villa'],
  ['commercial', 'Commercial'],
] as const;
export const BUDGET_BANDS = [
  ['under_1l', 'Under ₹1 lakh'],
  ['1l_3l', '₹1–3 lakh'],
  ['3l_7l', '₹3–7 lakh'],
  ['7l_15l', '₹7–15 lakh'],
  ['over_15l', 'Over ₹15 lakh'],
] as const;
export const BUSINESS_TYPES = [
  ['individual', 'Individual'],
  ['proprietorship', 'Proprietorship'],
  ['partnership', 'Partnership'],
  ['private_limited', 'Private limited'],
  ['public_limited', 'Public limited'],
  ['llp', 'LLP'],
  ['trust', 'Trust'],
  ['society', 'Society'],
] as const;
/** A design or building firm is one of these (trade-accounts.md); not an individual or a trust. */
const TRADE_BUSINESS_TYPES = [
  'proprietorship',
  'partnership',
  'llp',
  'private_limited',
  'public_limited',
] as const;
export const PROFESSIONS = [
  ['interior_designer', 'Interior designer'],
  ['architect', 'Architect'],
  ['contractor', 'Contractor'],
  ['other', 'Something else'],
] as const;

export const PAN_PATTERN = /^[A-Z]{5}\d{4}[A-Z]$/;
export const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PINCODE = /^[1-9]\d{5}$/;
/** Shown services and trades: nine, and "something else" or "later" as the tenth row. */
const LISTED = 9;
export const MAX_DOCUMENTS = 4;
export const MAX_PINCODES = 20;
export const DOCUMENT_TYPES = ['image/jpeg', 'image/png', 'application/pdf'] as const;

const HELP = 'Reply AGENT to talk to a person, or STOP to end.';

/** Questions answered with a name: an entry word typed there is the answer (§3.1). */
export const FREE_TEXT_STEPS: readonly string[] = ['business_name', 'legal_name'];

/** "Hello, World!" → "hello world": how words and titles are compared. */
const words = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const option = (id: string, title: string): SessionOption => ({
  id,
  title: title.length > MAX_OPTION_TITLE ? `${title.slice(0, MAX_OPTION_TITLE - 1)}…` : title,
});

const ENTRY: Record<string, FlowKind | 'menu'> = {
  enquiry: 'enquiry',
  enquire: 'enquiry',
  quote: 'enquiry',
  'get a quote': 'enquiry',
  vendor: 'vendor',
  pro: 'vendor',
  seller: 'seller',
  sell: 'seller',
  trade: 'trade',
  'trade account': 'trade',
  menu: 'menu',
  start: 'menu',
};
const KINDS: readonly FlowKind[] = ['enquiry', 'vendor', 'seller', 'trade'];

/**
 * The part each flow's sign-up belongs to (editions.md E-D9, as Identity's `orgKindOn`): a vendor
 * is Pro's, a seller Seller Hub's, a trade account buys from the store; an enquiry is the CRM's,
 * in every edition.
 */
const FLOW_PARTS: Record<FlowKind, EditionPart | null> = {
  enquiry: null,
  vendor: 'app.pro',
  seller: 'app.seller',
  trade: 'commerce',
};

/** The flows an edition offers: Materials no vendor sign-up, Projects no seller or trade account. */
export function flowKindsOf(edition: Edition = DEFAULT_EDITION): FlowKind[] {
  return KINDS.filter((kind) => {
    const part = FLOW_PARTS[kind];
    return part === null || partOn(edition, part);
  });
}

/**
 * An entry word or a menu choice: which flow to start, or the menu; null for anything else. A
 * flow the edition does not offer, asked for by word or by an old menu's button, shows the menu.
 */
export function entryOf(input: FlowInput, edition?: Edition): FlowKind | 'menu' | null {
  const chosen = input.replyId?.startsWith('start:') ? input.replyId.slice(6) : null;
  const entry =
    chosen && (KINDS as readonly string[]).includes(chosen)
      ? (chosen as FlowKind)
      : (ENTRY[words(input.text)] ?? null);
  if (entry === null || entry === 'menu') return entry;
  return flowKindsOf(edition).includes(entry) ? entry : 'menu';
}

/** Commands at any step (§3.2). */
export function commandOf(input: FlowInput): 'stop' | 'human' | 'menu' | null {
  if (input.replyId === 'human') return 'human';
  const said = words(input.text);
  if (said === 'stop' || said === 'cancel') return 'stop';
  if (said === 'agent' || said === 'human' || said === 'person' || said === 'talk to a person') {
    return 'human';
  }
  if (said === 'menu') return 'menu';
  return null;
}

const MENU_TITLE: Record<FlowKind, string> = {
  enquiry: 'Get a quote',
  vendor: 'Work with us',
  seller: 'Sell with us',
  trade: 'Trade account',
};

/** The enquiry's words where the edition sells no work, only materials (a quote is for work). */
const SHOP_ENQUIRY_TITLE = 'Ask about materials';

/** A flow's menu title in this edition. */
const menuTitle = (kind: FlowKind, edition: Edition = DEFAULT_EDITION): string =>
  kind === 'enquiry' && !productOn(edition, 'projects') ? SHOP_ENQUIRY_TITLE : MENU_TITLE[kind];

export const menu = (ctx: FlowContext): Prompt => ({
  text: `Welcome to ${ctx.brand}. What would you like to do?`,
  options: [
    ...flowKindsOf(ctx.edition).map((kind) =>
      option(`start:${kind}`, menuTitle(kind, ctx.edition)),
    ),
    option('human', 'Talk to a person'),
  ],
});

export const REPLIES = {
  stopped: 'Stopped. Send MENU any time to start again.',
  // TC-05 (messaging-consent.md MC4): STOP and START outside a flow, for offers on both channels.
  optedOut:
    'You will get no more offers from us on SMS or WhatsApp. Updates about your orders, bookings and projects still come. Send START to allow offers again.',
  optedIn:
    'Offers to this number are allowed again where you have chosen them. Send STOP any time.',
  human: 'A person from our team will reply here soon.',
  enquiryDone:
    'Thank you. Our team has your enquiry and will reply here or call you soon. Send MENU to start something else.',
  handingOver:
    'Thank you. We are preparing a link to finish your application on the web; it will arrive here in a moment.',
  onItsWay: 'Your link is on its way; it will arrive here in a moment.',
} as const;

const KIND_NAME: Record<Exclude<FlowKind, 'enquiry'>, string> = {
  vendor: 'vendor',
  seller: 'seller',
  trade: 'trade account',
};

/** The question for a step. */
export function prompt(step: Step, state: FlowState, ctx: FlowContext): Prompt {
  switch (step) {
    case 'service':
      return {
        text: 'What do you need help with?',
        options: [
          ...ctx.services.slice(0, LISTED).map((s) => option(`svc:${s.code}`, s.name)),
          option('svc:other', 'Something else'),
        ],
      };
    case 'property_type':
      return {
        text: 'What kind of property is it?',
        options: PROPERTY_TYPES.map(([id, title]) => option(`pt:${id}`, title)),
      };
    case 'pincode':
      return { text: 'What is the PIN code of the property? (six digits)' };
    case 'budget':
      return {
        text: 'Roughly what is your budget?',
        options: BUDGET_BANDS.map(([id, title]) => option(`bb:${id}`, title)),
      };
    case 'business_name':
      return {
        text:
          state.kind === 'trade'
            ? 'What is your firm called?'
            : 'What is your business called? (as your customers know it)',
      };
    case 'business_type':
      return {
        text: 'What kind of business is it?',
        options: BUSINESS_TYPES.filter(
          ([id]) =>
            state.kind !== 'trade' || (TRADE_BUSINESS_TYPES as readonly string[]).includes(id),
        ).map(([id, title]) => option(`bt:${id}`, title)),
      };
    case 'legal_name':
      return {
        text: 'What is the legal name on its PAN or GST registration?',
        options: [option('same', 'Same as the name above')],
      };
    case 'gst':
      return {
        text: 'Is the business registered for GST?',
        options: [
          option('gst:registered', 'Yes, it has a GSTIN'),
          option('gst:unregistered', 'No GSTIN'),
        ],
      };
    case 'gstin':
      return { text: 'Please type the GSTIN (15 characters). We read the PAN from it.' };
    case 'pan':
      return { text: 'Please type the PAN (10 characters, like ABCDE1234F).' };
    case 'trade':
      return {
        text: 'What is your main trade? You can add more on the app.',
        options: [
          ...ctx.trades.slice(0, LISTED).map((t) => option(`tr:${t.code}`, t.name)),
          option('tr:later', 'Choose on the app'),
        ],
      };
    case 'pincodes':
      return {
        text: `Which PIN codes do you work in? Send them separated by commas (up to ${MAX_PINCODES}).`,
      };
    case 'profession':
      return {
        text: 'What does your firm do?',
        options: PROFESSIONS.map(([id, title]) => option(`pf:${id}`, title)),
      };
    case 'documents': {
      const gst = state.answers.gstClassification === 'registered' ? ' and GST certificate' : '';
      return {
        text: `Last step: send photos (or PDFs) of your PAN card${gst}, up to ${MAX_DOCUMENTS}; please do not send your Aadhaar card. Tap Done when you have sent them (or now, to skip them).`,
        options: [option('docs:done', 'Done')],
      };
    }
  }
}

/** The first question of a flow. */
export function start(kind: FlowKind, ctx: FlowContext): { state: FlowState; reply: Prompt } {
  const state: FlowState = {
    kind,
    step: kind === 'enquiry' ? 'service' : 'business_name',
    answers: {},
    secrets: {},
  };
  const intro =
    kind === 'enquiry'
      ? 'Let us get you a quote. Four quick questions.'
      : `Let us start your ${KIND_NAME[kind]} application. You will finish it on the web, where you check it and give your consent.`;
  const first = prompt(state.step, state, ctx);
  return { state, reply: { ...first, text: `${intro} ${HELP}\n\n${first.text}` } };
}

/** The option of `options` the customer chose: tapped, typed out, or its number. */
function chosen(input: FlowInput, options: readonly SessionOption[]): SessionOption | undefined {
  if (input.replyId) {
    const tapped = options.find((o) => o.id === input.replyId);
    if (tapped) return tapped;
  }
  const said = words(input.text);
  if (!said) return undefined;
  const number = Number(said);
  if (Number.isInteger(number) && number >= 1 && number <= options.length) {
    return options[number - 1];
  }
  return options.find((o) => words(o.title) === said);
}

/** The step after `step` for this flow and its answers so far. */
function after(step: Step, state: FlowState, ctx: FlowContext): Step | 'done' {
  const { kind, answers } = state;
  switch (step) {
    case 'service':
      return 'property_type';
    case 'property_type':
      return 'pincode';
    case 'pincode':
      return 'budget';
    case 'budget':
      return 'done';
    case 'business_name':
      return 'business_type';
    case 'business_type':
      return 'legal_name';
    case 'legal_name':
      // Sellers of goods are GST-registered (network.md I3).
      return kind === 'seller' ? 'gstin' : 'gst';
    case 'gst':
      return answers.gstClassification === 'registered' ? 'gstin' : 'pan';
    case 'gstin':
    case 'pan':
      if (kind === 'vendor') return ctx.trades.length > 0 ? 'trade' : 'pincodes';
      return kind === 'trade' ? 'profession' : 'documents';
    case 'trade':
      return 'pincodes';
    case 'pincodes':
    case 'profession':
      return 'documents';
    case 'documents':
      return 'done';
  }
}

const again = (state: FlowState, ctx: FlowContext, why: string): Advance => {
  const question = prompt(state.step, state, ctx);
  return { state, done: false, reply: { ...question, text: `${why}\n\n${question.text}` } };
};

/** Moves to the next step, or finishes, with `answers` and `secrets` merged in. */
function next(
  state: FlowState,
  ctx: FlowContext,
  answers: Answers,
  secrets: Secrets = {},
  stored?: string,
): Advance {
  const merged: FlowState = {
    ...state,
    answers: { ...state.answers, ...answers },
    secrets: { ...state.secrets, ...secrets },
  };
  const step = after(state.step, merged, ctx);
  if (step === 'done') {
    const reply = merged.kind === 'enquiry' ? REPLIES.enquiryDone : REPLIES.handingOver;
    return { state: merged, done: true, reply: { text: reply }, stored };
  }
  const moved = { ...merged, step };
  return { state: moved, done: false, reply: prompt(step, moved, ctx), stored };
}

const PICK = 'Please choose one of the options.';
const LEGAL_NAME = '[legal name]';
const codeOf = (picked: SessionOption) => picked.id.slice(picked.id.indexOf(':') + 1);
const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Takes the customer's answer to the current step. */
export function advance(state: FlowState, input: FlowInput, ctx: FlowContext): Advance {
  const { step } = state;
  if (input.media && step !== 'documents') {
    return again(state, ctx, 'Please answer in words for now; photos come at the last step.');
  }
  const options = prompt(step, state, ctx).options ?? [];
  switch (step) {
    case 'service': {
      const picked = chosen(input, options);
      if (!picked) return again(state, ctx, PICK);
      const code = codeOf(picked);
      return next(state, ctx, { serviceCode: code === 'other' ? null : code });
    }
    case 'property_type': {
      const picked = chosen(input, options);
      if (!picked) return again(state, ctx, PICK);
      return next(state, ctx, { propertyType: codeOf(picked) as Answers['propertyType'] });
    }
    case 'pincode': {
      const pincode = input.text.replace(/\s+/g, '');
      if (!PINCODE.test(pincode)) return again(state, ctx, 'That is not a six-digit PIN code.');
      return next(state, ctx, { pincode });
    }
    case 'budget': {
      const picked = chosen(input, options);
      if (!picked) return again(state, ctx, PICK);
      return next(state, ctx, { budgetBand: codeOf(picked) as Answers['budgetBand'] });
    }
    case 'business_name': {
      const name = tidy(input.text);
      if (name.length < 2 || name.length > 120) {
        return again(state, ctx, 'Please send a name of 2 to 120 characters.');
      }
      return next(state, ctx, { businessName: name });
    }
    case 'business_type': {
      const picked = chosen(input, options);
      if (!picked) return again(state, ctx, PICK);
      return next(state, ctx, { businessType: codeOf(picked) as Answers['businessType'] });
    }
    case 'legal_name': {
      const same = input.replyId === 'same' || words(input.text) === 'same';
      const name = same ? (state.answers.businessName ?? '') : tidy(input.text);
      if (name.length < 2 || name.length > 200) {
        return {
          ...again(state, ctx, 'Please send a name of 2 to 200 characters.'),
          stored: LEGAL_NAME,
        };
      }
      const registered: Answers =
        state.kind === 'seller' ? { gstClassification: 'registered' } : {};
      // The inbox keeps no legal name (W4): a proprietor's is their own.
      return next(state, ctx, registered, { legalName: name }, LEGAL_NAME);
    }
    case 'gst': {
      const picked = chosen(input, options);
      if (!picked) return again(state, ctx, PICK);
      return next(state, ctx, {
        gstClassification: codeOf(picked) === 'registered' ? 'registered' : 'unregistered',
      });
    }
    case 'gstin': {
      const gstin = input.text.replace(/\s+/g, '').toUpperCase();
      const stored = maskedNumber('GSTIN', gstin);
      if (!GSTIN_PATTERN.test(gstin)) {
        return { ...again(state, ctx, 'That does not look like a GSTIN.'), stored };
      }
      // I4: a GSTIN carries its PAN, so the PAN is typed once.
      return next(state, ctx, {}, { gstin, pan: gstin.slice(2, 12) }, stored);
    }
    case 'pan': {
      const pan = input.text.replace(/\s+/g, '').toUpperCase();
      const stored = maskedNumber('PAN', pan);
      if (!PAN_PATTERN.test(pan)) {
        return { ...again(state, ctx, 'That does not look like a PAN.'), stored };
      }
      return next(state, ctx, {}, { pan }, stored);
    }
    case 'trade': {
      const picked = chosen(input, options);
      if (!picked) return again(state, ctx, PICK);
      const code = codeOf(picked);
      return next(state, ctx, { trades: code === 'later' ? [] : [code] });
    }
    case 'pincodes': {
      const found = [...new Set(input.text.match(/\d{6}/g) ?? [])].filter((p) => PINCODE.test(p));
      if (found.length === 0)
        return again(state, ctx, 'Please send at least one six-digit PIN code.');
      if (found.length > MAX_PINCODES) {
        return again(state, ctx, `Please send at most ${MAX_PINCODES}; add more on the app.`);
      }
      return next(state, ctx, { servicePincodes: found });
    }
    case 'profession': {
      const picked = chosen(input, options);
      if (!picked) return again(state, ctx, PICK);
      return next(state, ctx, { profession: codeOf(picked) as Answers['profession'] });
    }
    case 'documents':
      return documents(state, input, ctx);
  }
}

function documents(state: FlowState, input: FlowInput, ctx: FlowContext): Advance {
  const held = state.answers.documents ?? [];
  if (input.media) {
    if (!(DOCUMENT_TYPES as readonly string[]).includes(input.media.contentType)) {
      return {
        state,
        done: false,
        reply: {
          text: 'Please send a photo (JPEG or PNG) or a PDF.',
          options: prompt('documents', state, ctx).options,
        },
      };
    }
    const kept = [...held, { ref: input.media.ref, contentType: input.media.contentType }];
    const moved: FlowState = { ...state, answers: { ...state.answers, documents: kept } };
    if (kept.length >= MAX_DOCUMENTS)
      return { state: moved, done: true, reply: { text: REPLIES.handingOver } };
    return {
      state: moved,
      done: false,
      reply: {
        text: `Got it (${kept.length} of ${MAX_DOCUMENTS}). Send another, or tap Done.`,
        options: prompt('documents', state, ctx).options,
      },
    };
  }
  const said = words(input.text);
  if (input.replyId === 'docs:done' || said === 'done' || said === 'skip') {
    return { state, done: true, reply: { text: REPLIES.handingOver } };
  }
  return again(state, ctx, 'Send a photo or a PDF, or tap Done.');
}

/** What the inbox keeps of a PAN or GSTIN answer (W4): its kind and last four characters. */
export function maskedNumber(kind: 'PAN' | 'GSTIN', value: string): string {
  return value.length >= 4 ? `[${kind} ending ${value.slice(-4)}]` : `[${kind}]`;
}

/** An option list as the inbox shows it beside the text. */
export const asText = (reply: Prompt): string =>
  reply.options && reply.options.length > 0
    ? `${reply.text}\n${reply.options.map((o) => `• ${o.title}`).join('\n')}`
    : reply.text;
