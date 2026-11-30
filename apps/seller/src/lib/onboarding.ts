// Onboarding in steps (docs/design/seller-hub.md §3, Q1): Network's view of the business, its
// pickup addresses and its categories as a checklist the seller can follow, each step's state in
// words. Derived, never stored. Pure: unit-tested.
import { plural } from './format';
import { authorityLine, authorityTodo, INVOICING_PATH } from './invoicing';
import type {
  CategoryApprovalStatus,
  InvoicingAuthorityView,
  LocationView,
  NetworkView,
} from './types';

export type StepState = 'done' | 'todo' | 'waiting' | 'blocked' | 'later';
export type StepKey = 'business' | 'locations' | 'categories' | 'review' | 'payout' | 'authority';

export interface Step {
  key: StepKey;
  title: string;
  state: StepState;
  detail: string;
  /** Where the step is done. */
  href: string;
}

export interface OnboardingInput {
  network: NetworkView | null;
  locations: readonly Pick<LocationView, 'status' | 'pickupContact'>[];
  categories: readonly { status: CategoryApprovalStatus; name: string | null }[];
  /** FG-06: the written authority to invoice in the seller's name; absent or null: not read. */
  authority?: InvoicingAuthorityView | null | undefined;
}

/**
 * A pickup address that ships orders: open, with someone for the carrier to ask for (a pickup
 * without one is refused, marketplace-orders.md Q13). The same rule as core-api's readiness
 * (`isPermittedOrigin`, seller-hub.md §3.1), so the steps, the overview and "Where you stand"
 * agree.
 */
export const shipsOrders = (l: Pick<LocationView, 'status' | 'pickupContact'>): boolean =>
  l.status === 'active' && l.pickupContact !== null;

/** "Tiles, Adhesives and 2 more". */
function names(list: readonly { name: string | null }[]): string {
  const known = list.map((c) => c.name ?? 'a category');
  return known.length <= 3
    ? known.join(', ')
    : `${known.slice(0, 3).join(', ')} and ${known.length - 3} more`;
}

function businessStep(network: NetworkView | null): Step {
  const base = {
    key: 'business' as const,
    title: 'Business details',
    href: '/onboarding#business',
  };
  const party = network?.party;
  if (!party) {
    return {
      ...base,
      state: 'todo',
      detail: 'Legal name, PAN, GSTIN and registered address; we check PAN and GST at the source.',
    };
  }
  const done = party.panVerified && party.gstinVerified && party.registeredAddress !== null;
  if (done) {
    return {
      ...base,
      state: 'done',
      detail: `PAN ending ${party.panLast4} verified, GSTIN ${party.gstin ?? ''} active.`,
    };
  }
  return party.status === 'draft'
    ? {
        ...base,
        state: 'todo',
        detail: 'Save your PAN, GSTIN and registered address; we check them at the source.',
      }
    : { ...base, state: 'blocked', detail: 'Your details need a change; write to us.' };
}

function locationsStep(input: OnboardingInput): Step {
  const base = { key: 'locations' as const, title: 'Pickup addresses', href: '/locations' };
  if (!input.network) return { ...base, state: 'later', detail: 'Once your details are saved.' };
  const ready = input.locations.filter(shipsOrders).length;
  if (ready > 0) {
    return {
      ...base,
      state: 'done',
      detail: `${plural(ready, 'pickup address', 'pickup addresses')} ready to ship orders.`,
    };
  }
  return input.locations.some((l) => l.status === 'active')
    ? { ...base, state: 'todo', detail: 'Name who hands goods to the carrier at your address.' }
    : { ...base, state: 'todo', detail: 'Add the warehouse or shop you ship from.' };
}

function categoriesStep(input: OnboardingInput): Step {
  const base = { key: 'categories' as const, title: 'Categories you sell', href: '/categories' };
  if (!input.network) return { ...base, state: 'later', detail: 'Once your details are saved.' };
  const by = (status: CategoryApprovalStatus) =>
    input.categories.filter((c) => c.status === status);
  const approved = by('approved');
  if (approved.length > 0)
    return { ...base, state: 'done', detail: `Approved: ${names(approved)}.` };
  const asked = by('requested');
  if (asked.length > 0) {
    return { ...base, state: 'waiting', detail: `We are reviewing ${names(asked)}.` };
  }
  const refused = [...by('rejected'), ...by('revoked')];
  if (refused.length > 0) {
    return {
      ...base,
      state: 'blocked',
      detail: `Not approved for ${names(refused)}. See our note, or ask for another.`,
    };
  }
  return { ...base, state: 'todo', detail: 'Ask to sell in the categories you stock.' };
}

function reviewStep(network: NetworkView | null, businessDone: boolean): Step {
  const base = { key: 'review' as const, title: 'Our review', href: '/onboarding#review' };
  const status = network?.party.status;
  switch (status) {
    case 'verified':
      return { ...base, state: 'done', detail: 'Verified.' };
    case 'in_review':
      return {
        ...base,
        state: 'waiting',
        detail: 'We are checking your details: two working days.',
      };
    case 'rejected':
      return { ...base, state: 'blocked', detail: 'Not approved. See our note.' };
    case 'suspended':
      return { ...base, state: 'blocked', detail: 'Suspended. See our note.' };
    default:
      return businessDone
        ? { ...base, state: 'todo', detail: 'Send your application: your details are ready.' }
        : { ...base, state: 'later', detail: 'Once your business details are done.' };
  }
}

function payoutStep(network: NetworkView | null): Step {
  const base = { key: 'payout' as const, title: 'Payout account', href: '/onboarding#payout' };
  const party = network?.party;
  switch (party?.payoutStatus) {
    case 'activated':
      return {
        ...base,
        state: 'done',
        detail: `Active, account ending ${party.bankLast4 ?? '····'}.`,
      };
    case 'created':
      return { ...base, state: 'waiting', detail: 'The bank is checking it.' };
    case 'needs_clarification':
      return {
        ...base,
        state: 'blocked',
        detail: 'The bank needs more details; we will call you.',
      };
    case 'suspended':
      return { ...base, state: 'blocked', detail: 'Suspended by the bank; we will call you.' };
    case 'outdated':
      return {
        ...base,
        state: 'blocked',
        detail: 'Your business details changed; we will set up your payout account again.',
      };
    default:
      return party?.status === 'verified'
        ? { ...base, state: 'todo', detail: 'Add the bank account your payouts go to.' }
        : { ...base, state: 'later', detail: 'Opens once you are verified.' };
  }
}

/** FG-06 (seller-invoicing.md §5): the written authority for invoices issued in its name. */
function authorityStep(input: OnboardingInput): Step {
  const base = {
    key: 'authority' as const,
    title: 'Invoicing authority',
    href: `${INVOICING_PATH}#invoicing-authority`,
  };
  const view = input.authority;
  if (!input.network || !view) {
    return { ...base, state: 'later', detail: 'Once your details are saved.' };
  }
  const line = authorityLine(view);
  if (line === 'current') {
    return { ...base, state: 'done', detail: `Accepted, version ${view.terms.version}.` };
  }
  if (line === 'revoked') {
    return { ...base, state: 'blocked', detail: 'Withdrawn: accept it again to be invoiced.' };
  }
  return authorityTodo(line) || line === 'notRequired'
    ? {
        ...base,
        state: 'todo',
        detail: 'Let us issue your tax invoices in your name: read and accept the authority.',
      }
    : { ...base, state: 'done', detail: 'Not needed while you are not registered for GST.' };
}

/** Q1: the steps, in the order a seller does them; the authority (FG-06) last. */
export function onboardingSteps(input: OnboardingInput): Step[] {
  const business = businessStep(input.network);
  return [
    business,
    locationsStep(input),
    categoriesStep(input),
    reviewStep(input.network, business.state === 'done'),
    payoutStep(input.network),
    authorityStep(input),
  ];
}

/** The step to do now: the first that needs the seller. */
export const nextStep = (steps: readonly Step[]): Step | undefined =>
  steps.find((s) => s.state === 'todo' || s.state === 'blocked');

/**
 * §3: eligible in Network with its registered address saved (the storefront sells only then,
 * price-list.ts `sellingSellers`), a pickup address that ships orders and an approved category.
 * core-api's readiness (§3.1) decides alike.
 */
export const readyToSell = (input: OnboardingInput): boolean =>
  input.network?.eligibility.eligible === true &&
  input.network.party.registeredAddress !== null &&
  input.locations.some(shipsOrders) &&
  input.categories.some((c) => c.status === 'approved');
