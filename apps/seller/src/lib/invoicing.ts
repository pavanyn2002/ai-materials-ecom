// The written authority for the platform to issue the seller's tax invoices, and its turnover band
// (docs/design/seller-invoicing.md §5; FG-06): where it stands in words, whether the banner shows,
// the onboarding step, the bands' words and the form's reader. Pure: unit-tested.
import { day, rupees } from './format';
import type { InvoicingAuthorityView } from './types';

export const INVOICING_PATH = '/invoicing';

type View = Pick<InvoicingAuthorityView, 'status' | 'authorises' | 'inGrace' | 'needed'> & {
  terms: Pick<InvoicingAuthorityView['terms'], 'required' | 'graceUntil'>;
  latest: Pick<NonNullable<InvoicingAuthorityView['latest']>, 'version'> | null;
};

/** The grace period's last day (an IST `YYYY-MM-DD`) in words, "31 Jan 2027"; empty when none. */
function graceDay(view: View): string {
  const until = view.terms.graceUntil ?? '';
  return /^\d{4}-\d{2}-\d{2}$/.test(until) ? day(until) : until;
}

/** What the seller is told about its authority. */
export type AuthorityLine =
  | 'notNeeded'
  | 'current'
  | 'revoked'
  | 'grace'
  | 'outdatedHonoured'
  | 'outdated'
  | 'missing'
  | 'notRequired';

export function authorityLine(view: View): AuthorityLine {
  if (!view.needed) return 'notNeeded';
  if (view.status === 'current') return 'current';
  // A withdrawal stops invoices in the seller's name, required or not.
  if (view.status === 'revoked') return 'revoked';
  if (!view.terms.required) return 'notRequired';
  if (view.inGrace) return 'grace';
  if (view.status === 'outdated') return view.authorises ? 'outdatedHonoured' : 'outdated';
  return 'missing';
}

/** Whether the owner is asked to act (the banner and the step). */
export const authorityTodo = (line: AuthorityLine): boolean =>
  line === 'missing' ||
  line === 'outdated' ||
  line === 'outdatedHonoured' ||
  line === 'grace' ||
  line === 'revoked';

/** Whether its invoices are stopped now (the line is a warning, not a note). */
export const authorityBlocks = (line: AuthorityLine): boolean =>
  line === 'missing' || line === 'outdated' || line === 'revoked';

/** The line in words. */
export function authorityText(view: View): string {
  const accepted = view.latest?.version ?? '';
  switch (authorityLine(view)) {
    case 'notNeeded':
      return 'Not needed while you are not registered for GST.';
    case 'current':
      return 'Accepted. We issue your tax invoices, credit notes and debit notes in your name.';
    case 'revoked':
      return 'You withdrew it. We issue no new invoice in your name, so orders cannot be dispatched until you accept it again.';
    case 'notRequired':
      return 'Not asked for just now. Accept it now so nothing waits once it is.';
    case 'grace':
      return `Accept it by ${graceDay(view)}. After that day, orders cannot be dispatched until you do.`;
    case 'outdatedHonoured':
      return `We have updated the authority. You accepted version ${accepted}; it still counts for now. Read and accept the new version.`;
    case 'outdated':
      return `We have updated the authority. You accepted version ${accepted}: accept the new version before your next order is dispatched.`;
    case 'missing':
      return 'Not accepted yet. Until you accept it, we cannot issue your tax invoice, so orders cannot be dispatched.';
  }
}

/** The text's paragraphs, as the register keeps them (a blank line between). */
export const authorityParagraphs = (text: string): string[] =>
  text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

export type TurnoverBand = NonNullable<InvoicingAuthorityView['einvoicing']['band']>;

/** The bands, lowest first, in words. */
export const TURNOVER_BANDS: readonly { value: TurnoverBand; label: string }[] = [
  { value: 'upto_5cr', label: 'Up to ₹5 crore' },
  { value: '5cr_to_10cr', label: 'More than ₹5 crore, up to ₹10 crore' },
  { value: '10cr_to_20cr', label: 'More than ₹10 crore, up to ₹20 crore' },
  { value: '20cr_to_50cr', label: 'More than ₹20 crore, up to ₹50 crore' },
  { value: '50cr_to_100cr', label: 'More than ₹50 crore, up to ₹100 crore' },
  { value: '100cr_to_500cr', label: 'More than ₹100 crore, up to ₹500 crore' },
  { value: 'above_500cr', label: 'More than ₹500 crore' },
];

export const bandLabel = (band: TurnoverBand | null): string =>
  TURNOVER_BANDS.find((b) => b.value === band)?.label ?? 'Not given yet';

/** The form's band, or null when it is not one of the bands. */
export function bandFrom(form: FormData): TurnoverBand | null {
  const value = String(form.get('turnoverBand') ?? '');
  return TURNOVER_BANDS.find((b) => b.value === value)?.value ?? null;
}

/** ₹1 crore in paise. */
const CRORE_PAISE = 1_000_000_000n;

/** The threshold in words: "₹5 crore". */
export function thresholdText(paise: string): string {
  const value = BigInt(paise);
  return value % CRORE_PAISE === 0n ? `₹${value / CRORE_PAISE} crore` : rupees(paise);
}

/** What the band means for the seller's invoices. */
export function einvoicingText(einvoicing: InvoicingAuthorityView['einvoicing']): string {
  if (einvoicing.band === null) {
    return 'Tell us your turnover band: it decides whether your invoices to registered businesses need an IRN.';
  }
  return einvoicing.applies
    ? `Above ${thresholdText(einvoicing.thresholdPaise)}: your invoices, credit notes and debit notes to registered businesses get an IRN and QR code before they reach the buyer.`
    : `Not above ${thresholdText(einvoicing.thresholdPaise)}: your invoices need no IRN.`;
}

/**
 * The banner: the authority to act on, or the band not given; null: none. Where it shows is
 * `bannerShowsOn`'s to say.
 */
export function bannerOf(view: InvoicingAuthorityView | null): string | null {
  if (!view || !view.needed) return null;
  const line = authorityLine(view);
  if (authorityTodo(line)) {
    return line === 'grace'
      ? `Give us your written authority to issue your tax invoices by ${graceDay(view)}.`
      : line === 'revoked'
        ? 'You withdrew your authority for us to issue your tax invoices: orders cannot be dispatched until you accept it again.'
        : line === 'outdatedHonoured'
          ? 'We have updated the authority to issue your tax invoices: read and accept the new version.'
          : 'Give us your written authority to issue your tax invoices: orders cannot be dispatched without it.';
  }
  if (view.einvoicing.band === null) {
    return 'Tell us your turnover band, so we know whether your invoices need an IRN.';
  }
  return null;
}

/** Whether the banner's cause stops orders being dispatched now (it then shows on order pages). */
export function bannerBlocks(view: InvoicingAuthorityView | null): boolean {
  if (!view || !view.needed) return false;
  const line = authorityLine(view);
  return authorityTodo(line) && authorityBlocks(line);
}

/** The pages where a dispatch waits on the authority. */
const DISPATCH_PATHS = ['/orders', '/queue', '/seller-orders'] as const;

const within = (path: string, base: string) => path === base || path.startsWith(`${base}/`);

/**
 * Where the banner shows (seller-invoicing.md §5, narrowed): the overview and Invoicing, where
 * the business is set up; and the order pages too while dispatch is stopped, since that is where
 * it blocks the seller. Not on every page: a band not given blocks nothing.
 */
export function bannerShowsOn(path: string, blocksDispatch: boolean): boolean {
  if (path === '/' || within(path, INVOICING_PATH)) return true;
  return blocksDispatch && DISPATCH_PATHS.some((base) => within(path, base));
}
