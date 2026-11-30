// The seller's readiness in words (docs/design/seller-hub.md §3.1, plan TD-08b): core-api reads
// what Network and Commerce keep (`GET /v1/orgs/:orgId/network/readiness`) and names each missing
// item with the page that fixes it; this file says it, links it, and words the verification, the
// pickup addresses and the authorisations. Pure: unit-tested.
import { count, plural } from './format';
import type { MissingItemView, OriginView, ReadinessView } from './types';
import type { StepState } from './onboarding';

type Page = MissingItemView['page'];

/** Where each page core-api names is in Seller Hub. */
export const PAGE_HREF: Record<Page, string> = {
  business: '/onboarding#business',
  locations: '/locations',
  categories: '/categories',
  review: '/onboarding#review',
  payout: '/onboarding#payout',
  offers: '/offers',
};

/** A pickup address by its code, as the seller named it; its id if it has gone. */
const codeOf = (origins: readonly OriginView[], locationId: string | null) =>
  origins.find((o) => o.locationId === locationId)?.code ?? 'a pickup address';

/** One missing item as the seller reads it: what to do, in a sentence. */
export function missingText(item: MissingItemView, origins: readonly OriginView[]): string {
  switch (item.code) {
    case 'business_details':
      return 'Save your business details: legal name, PAN, GSTIN and registered address.';
    case 'pan_unverified':
      return 'Your PAN is not checked yet: save your details so we check it at the source.';
    case 'gstin_unverified':
      return 'Your GSTIN is not checked yet: save your details so we check it at the source.';
    case 'registered_address':
      return 'Add your registered business address, as on your GST registration.';
    case 'pickup_address':
      return 'Add an open pickup address you ship from.';
    case 'pickup_contact':
      return `Name who hands goods to the carrier at ${codeOf(origins, item.locationId)}.`;
    case 'category':
      return 'Ask to sell in the categories you stock.';
    case 'application_unsent':
      return 'Send your application for our review.';
    case 'application_refused':
      return 'Our review did not pass: read our note above and write to us.';
    case 'payout_account':
      return 'Add the bank account your payouts go to.';
    case 'payout_attention':
      return 'Your payout account needs attention: we will call you.';
    case 'stock_unconfirmed': {
      const where = codeOf(origins, item.locationId);
      const offers = plural(item.count ?? 0, 'offer');
      return `Count stock again at ${where}: ${offers} on sale with an old count or none.`;
    }
  }
}

/** Where the item is fixed: its page; an address's stock opens its offers that need a count. */
export function missingHref(item: MissingItemView): string {
  if (item.code === 'stock_unconfirmed' && item.locationId) {
    return `/offers?location=${encodeURIComponent(item.locationId)}&count=1`;
  }
  return PAGE_HREF[item.page];
}

/** One check: its badge's state and word, and a line beside it only when it adds something. */
export interface CheckRow {
  label: string;
  state: StepState;
  badge: string;
  detail: string | null;
}

type Party = NonNullable<ReadinessView['party']>;

const REVIEW: Record<Party['status'], Pick<CheckRow, 'state' | 'badge'>> = {
  draft: { state: 'todo', badge: 'Not sent yet' },
  in_review: { state: 'waiting', badge: 'With us' },
  verified: { state: 'done', badge: 'Verified' },
  rejected: { state: 'blocked', badge: 'Not approved' },
  suspended: { state: 'blocked', badge: 'Suspended' },
};

/** The payout account's state in a word, and what it means in a line. */
const PAYOUT: Record<Party['payoutStatus'], Pick<CheckRow, 'state' | 'badge' | 'detail'>> = {
  activated: { state: 'done', badge: 'Active', detail: null },
  created: { state: 'waiting', badge: 'With the bank', detail: null },
  none: { state: 'todo', badge: 'To do', detail: 'Not added yet' },
  needs_clarification: {
    state: 'blocked',
    badge: 'Needs attention',
    detail: 'The bank needs more details; we will call you.',
  },
  suspended: {
    state: 'blocked',
    badge: 'Needs attention',
    detail: 'Suspended by the bank; we will call you.',
  },
  outdated: {
    state: 'blocked',
    badge: 'Needs attention',
    detail: 'Your business details changed; we will set it up again.',
  },
};

function payoutRow(status: Party['payoutStatus'], last4: string | null): CheckRow {
  const row = PAYOUT[status];
  const ending = status === 'activated' ? `Account ending ${last4 ?? '····'}` : row.detail;
  return { label: 'Bank account', ...row, detail: ending };
}

/** Checked at the source on save (PAN, GSTIN): verified, or not yet. */
type Checked = Pick<CheckRow, 'state' | 'badge' | 'detail'>;
const checked = (ok: boolean, detail: string | null): Checked =>
  ok
    ? { state: 'done', badge: 'Verified', detail }
    : { state: 'todo', badge: 'To do', detail: 'Not checked yet' };

/** Business, GST and bank as checked so far; nothing until the business applies. */
export function checkRows(party: ReadinessView['party']): CheckRow[] {
  if (party === null) return [];
  return [
    { label: 'PAN', ...checked(party.panVerified, 'At the source') },
    { label: 'GSTIN', ...checked(party.gstinVerified, party.gstin) },
    {
      label: 'Registered address',
      ...(party.registeredAddress
        ? { state: 'done' as const, badge: 'Saved', detail: null }
        : { state: 'todo' as const, badge: 'To do', detail: 'Not saved yet' }),
    },
    { label: 'Our review', ...REVIEW[party.status], detail: null },
    payoutRow(party.payoutStatus, party.bankLast4),
  ];
}

/** "Ships orders", or why an address does not. */
export function originState(origin: OriginView): { state: StepState; label: string } {
  if (origin.status === 'closed') return { state: 'later', label: 'Closed' };
  return origin.permitted
    ? { state: 'done', label: 'Ships orders' }
    : { state: 'blocked', label: 'Needs a pickup contact' };
}

/** "4 counted · 2 to count again · 3 not tracked", or null with nothing on sale there. */
export function originStockText(stock: OriginView['stock']): string | null {
  const again = stock.stale + stock.unconfirmed;
  const parts = [
    stock.confirmed > 0 ? `${count(stock.confirmed)} counted` : null,
    again > 0 ? `${count(again)} to count again` : null,
    stock.untracked > 0 ? `${count(stock.untracked)} not tracked` : null,
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** "Distributor of Kajaria in states 29, 32, at tier gold". */
export function authorisationText(a: ReadinessView['authorisations'][number]): string {
  const role = a.role === 'distributor' ? 'Distributor' : 'Dealer';
  const states = `${a.stateCodes.length === 1 ? 'state' : 'states'} ${a.stateCodes.join(', ')}`;
  return `${role} of ${a.brand} in ${states}${a.tier ? `, at tier ${a.tier}` : ''}`;
}
