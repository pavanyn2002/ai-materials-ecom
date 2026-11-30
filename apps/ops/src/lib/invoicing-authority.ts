// Registered vendors' and sellers' written authority for the platform to issue their tax invoices
// (TC-08; FG-06, seller-invoicing.md §5): the words Ops' list shows for each state, the counts in its
// head, the kinds and the turnover bands. Pure: unit-tested.

export type AuthorityStatus = 'current' | 'outdated' | 'missing' | 'revoked';
export type AuthorityKind = 'vendor' | 'seller';

export interface AuthorityEntry {
  status: AuthorityStatus;
  authorises: boolean;
  /** Authorised only by the grace (FG-06); absent: no. */
  inGrace?: boolean | undefined;
}

/** A state in words, saying whether invoices in the business's name may be issued now. */
export function authorityLabel(entry: AuthorityEntry): string {
  if (entry.status === 'current') return 'Accepted (current version)';
  if (entry.status === 'revoked') return 'Withdrawn by the business: invoices wait for it again';
  if (entry.inGrace) return 'Not accepted: invoiced in the grace period';
  if (entry.status === 'outdated') {
    return entry.authorises
      ? 'Earlier version: still counts, new one asked for'
      : 'Earlier version: invoices wait for the new one';
  }
  return entry.authorises ? 'None (not required now)' : 'None: invoices wait for it';
}

/** How many businesses' invoices wait for an authority (missing, withdrawn or not honoured). */
export const waitingCount = (entries: readonly AuthorityEntry[]): number =>
  entries.filter((e) => !e.authorises).length;

export const AUTHORITY_FILTERS: readonly { value: AuthorityStatus; label: string }[] = [
  { value: 'missing', label: 'None' },
  { value: 'revoked', label: 'Withdrawn' },
  { value: 'outdated', label: 'Earlier version' },
  { value: 'current', label: 'Current' },
];

export const KIND_FILTERS: readonly { value: AuthorityKind; label: string }[] = [
  { value: 'vendor', label: 'Vendors' },
  { value: 'seller', label: 'Sellers' },
];

const BANDS: Record<string, string> = {
  upto_5cr: 'Up to ₹5 crore',
  '5cr_to_10cr': '₹5–10 crore',
  '10cr_to_20cr': '₹10–20 crore',
  '20cr_to_50cr': '₹20–50 crore',
  '50cr_to_100cr': '₹50–100 crore',
  '100cr_to_500cr': '₹100–500 crore',
  above_500cr: 'Over ₹500 crore',
};

/** A business's declared turnover band and whether its B2B documents get an IRN, in words. */
export function einvoicingLabel(e: { band: string | null; applies: boolean }): string {
  if (e.band === null) return 'Not declared: no IRN';
  return `${BANDS[e.band] ?? e.band}: ${e.applies ? 'IRN on B2B documents' : 'no IRN'}`;
}
