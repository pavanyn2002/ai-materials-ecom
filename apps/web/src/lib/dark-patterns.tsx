// The yearly dark-pattern self-audit page's words (docs/design/consumer-protection-2026.md CP10):
// the thirteen dark patterns the Guidelines for Prevention and Regulation of Dark Patterns 2023
// specify (Annexure 1), each with what the platform does instead, and the frame around the latest
// certificate. Legal text, like the policies: English governs until a legal translation. Each "what
// we do" describes the code named beside it; change both together. The certificate itself is the
// owner's, from the settings (`compliance.dark_patterns.*`).
import type { BrandConfig } from '@brand/config';

export interface DarkPattern {
  id: string;
  name: string;
  /** What the pattern is, in the Guidelines' sense. */
  what: string;
  /** What {Brand} does instead. */
  instead: string;
}

export const darkPatternsFor = (brand: BrandConfig): readonly DarkPattern[] => [
  {
    // commerce/offer-rules.ts (holds), checkout payment window (checkout.payment.window_minutes)
    id: 'false-urgency',
    name: 'False urgency',
    what: 'Saying or implying that something is scarce or about to end when it is not, to rush a decision.',
    instead:
      'We show no countdowns, "only a few left" or "others are looking" claims. A time we state, such as how long a checkout holds stock for you, is the time the system really keeps.',
  },
  {
    // cart installations, sample boxes: opt-in, never ticked for you (CP7)
    id: 'basket-sneaking',
    name: 'Basket sneaking',
    what: 'Adding items, services or charges to a purchase without the buyer choosing them.',
    instead:
      'Nothing is added to your cart or a payment unless you choose it. Installation, samples and other extras are offered unticked.',
  },
  {
    id: 'confirm-shaming',
    name: 'Confirm shaming',
    what: 'Using guilt, fear or ridicule to push someone into a choice.',
    instead: 'Every choice, including saying no, is worded plainly and without blame.',
  },
  {
    // identity consents (compliance.md K5)
    id: 'forced-action',
    name: 'Forced action',
    what: 'Making someone buy, sign up or share more than they need in order to get what they asked for.',
    instead:
      'We ask only for what a booking, order or project needs. Marketing messages and sharing your project photos are separate choices you can refuse or withdraw at any time.',
  },
  {
    id: 'subscription-trap',
    name: 'Subscription trap',
    what: 'Making a subscription hard to cancel, hiding how, or charging after a free trial without clear consent.',
    instead: `${brand.names.product} charges customers no subscription. A plan paid over time, such as a maintenance plan, shows its full price and every visit before you pay.`,
  },
  {
    // the policies' ranking page (CP5): sponsored places labelled
    id: 'interface-interference',
    name: 'Interface interference',
    what: 'Designing a page to highlight one choice and hide or blur another that the buyer may want.',
    instead:
      'Choices are shown with the same weight. Prices, fees and the seller are shown as plainly as the button to pay.',
  },
  {
    id: 'bait-and-switch',
    name: 'Bait and switch',
    what: 'Advertising one result and delivering another, or a different price, without telling the buyer.',
    instead:
      'The price and the seller you are shown are what you pay and who supplies you. Our server prices every payment; nothing is priced in your browser.',
  },
  {
    // fee lines before payment (consumer-protection-2026.md CP7)
    id: 'drip-pricing',
    name: 'Drip pricing',
    what: 'Revealing charges only later in the buying journey, or after payment.',
    instead:
      'Before you pay, we show every amount line by line: the work or goods with GST, delivery, our platform fee with its GST, and the total. No fee is folded into another or added after.',
  },
  {
    // services/search sponsored-rules.ts (sponsored-placement.md)
    id: 'disguised-advertisement',
    name: 'Disguised advertisement',
    what: 'Presenting an advertisement as if it were ordinary content or a result.',
    instead:
      'A product a seller pays to show is labelled "Sponsored", sits apart from the results and never changes their order.',
  },
  {
    // comms preferences and quiet hours
    id: 'nagging',
    name: 'Nagging',
    what: 'Repeated requests, pop-ups or messages that interrupt and wear the buyer down.',
    instead:
      'Messages follow the choices you set for each channel and keep to quiet hours. Offers stop as soon as you turn them off.',
  },
  {
    id: 'trick-question',
    name: 'Trick question',
    what: 'Wording a question confusingly, for example with double negatives, to steer the answer.',
    instead: 'Questions, consents above all, are asked in plain words, one thing at a time.',
  },
  {
    id: 'saas-billing',
    name: 'SaaS billing',
    what: 'Charging recurring amounts silently, or continuing to charge without telling the buyer.',
    instead:
      'We charge nothing on our own: every payment is one you make yourself, for an amount you are shown first.',
  },
  {
    id: 'rogue-malware',
    name: 'Rogue malware',
    what: 'Software that misleads or harms, for example fake security warnings or hidden installs.',
    instead:
      'We install nothing on your device beyond our own web app, which you choose to add, and we show no fake warnings.',
  },
];

/** The page's frame, as the policies keep theirs: English governs. */
export const SELF_AUDIT_TEXT = {
  title: 'Dark-pattern self-audit',
  summary:
    'Every year we check our site and apps against the dark patterns the Government has specified, and publish a certificate of the result.',
  latestTitle: 'Latest certificate',
  none: 'No self-audit certificate has been published yet.',
  period: 'Period covered',
  auditedOn: 'Signed on',
  signedBy: 'Signed by',
  statement: 'Statement',
  signedCopy: 'The signed certificate',
  dueOn: 'The next self-audit is due by',
  overdue: 'The next self-audit is due: it was due by',
  earlierTitle: 'Earlier certificates',
  patternsTitle: 'The dark patterns we check for',
  patternsLede:
    'The Guidelines for Prevention and Regulation of Dark Patterns, 2023 name these thirteen. For each: what it is, and what we do instead.',
  whatLabel: 'What it is',
  insteadLabel: 'What we do',
  questions: 'If you think one of our pages misleads you, write to our Grievance Officer at',
} as const;
