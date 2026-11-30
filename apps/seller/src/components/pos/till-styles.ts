// The counter's sizes in the app's look (TF-UI-40; seller-pos.md §4.1): a shop counter's tablet,
// touched with a thumb, so every control is 48 px or more and the figures read from a step away.
// Class names only, for the terminal (a client component) and the printed bill.
import { CONTROL, cn, cta, type CtaTone } from '@brand/site-ui';

/** A button or link on the till: 48 px. */
export const till = (tone: CtaTone = 'outline') =>
  cn(cta(tone, 'lg'), 'min-h-12 px-5 no-underline');

/** A text field or select on the till: 48 px, the text large enough to read standing. */
// i18n-ignore: class names
export const TILL_CONTROL = cn(CONTROL, 'min-h-12 text-base sm:text-base');

/** A labelled field on the till: the words above, the control below. */
// i18n-ignore: class names
export const TILL_FIELD = 'text-ink flex min-w-0 flex-col gap-1.5 text-sm font-medium';

/** One of the till's white cards: the items, the payment, a saved bill. */
// i18n-ignore: class names
export const TILL_CARD =
  'rounded-container border-border bg-surface flex min-w-0 flex-col gap-4 border p-4 shadow-xs sm:p-5';

/** A warning line on the till (not announced: the bar's status is the one live region). */
// i18n-ignore: class names
export const TILL_WARN =
  'border-warning-border bg-warning-bg text-warning-fg rounded-xl border border-l-4 px-4 py-3 text-sm print:hidden';

/** Why the bill cannot be saved yet. */
// i18n-ignore: class names
export const TILL_PROBLEM =
  'border-danger-border bg-danger-bg text-danger-fg rounded-xl border border-l-4 px-4 py-3 text-sm';

/** A figure cell: right-aligned tabular numbers. */
// i18n-ignore: class names
export const NUM = 'text-right tabular-nums whitespace-nowrap';

/** One way to pay, as a large tile: the radio inside it is the control. */
// i18n-ignore: class names
export const METHOD_TILE =
  'border-border-strong bg-surface text-ink hover:bg-surface-sunken has-checked:border-success-border has-checked:bg-success-bg has-checked:text-success-fg has-focus-visible:ring-focus-ring grid min-h-14 cursor-pointer place-items-center rounded-xl border text-base font-semibold has-focus-visible:ring-3';

/** The bar over the till: the shop, the signal, the outbox and syncing, always in sight. */
// i18n-ignore: class names
export const TILL_BAR =
  'rounded-container border-border bg-surface sticky top-0 z-10 flex flex-wrap items-center gap-x-5 gap-y-2 border px-4 py-3 shadow-sm print:hidden';

/** The signal's word with a dot in its colour (drawn in CSS, so the word alone is the text). */
// i18n-ignore: class names
export const SIGNAL =
  "inline-flex items-center gap-2 font-semibold before:size-2.5 before:shrink-0 before:rounded-full before:bg-current before:content-['']";

/** The items beside the payment from tablet width; one column on a phone. */
// i18n-ignore: class names
export const TILL_MAIN =
  'grid min-w-0 grid-cols-1 items-start gap-4 md:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)] lg:grid-cols-[minmax(0,3fr)_minmax(20rem,2fr)]';

/** A search result: a large button with its name, price and stock. */
// i18n-ignore: class names
export const RESULT =
  'border-border bg-page text-ink hover:border-clay focus-visible:border-clay focus-visible:ring-focus-ring grid min-h-12 w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 rounded-xl border px-4 py-2 text-left outline-none focus-visible:ring-3 sm:grid-cols-[minmax(0,1fr)_auto_auto]';

/** The bill lines' header and body cells. */
// i18n-ignore: class names
export const CART_TH =
  'text-ink-muted border-border border-b px-2 py-2 text-left text-xs font-semibold tracking-wide uppercase';

// i18n-ignore: class names
export const CART_TD = 'text-ink border-border border-b px-2 py-2 align-middle';

/** The bill's total: large, to read from across the counter. */
// i18n-ignore: class names
export const TOTAL =
  'font-heading text-ink border-border mt-1 flex items-baseline justify-between gap-4 border-t pt-2 text-3xl font-semibold tracking-tight sm:text-4xl';

/** The customer's fold: a 48 px summary. */
// i18n-ignore: class names
export const SUMMARY =
  'text-ink hover:bg-surface-sunken focus-visible:ring-focus-ring flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 py-2 text-sm font-semibold outline-none focus-visible:ring-3 [&::-webkit-details-marker]:hidden';

// i18n-ignore: class names
export const CHEVRON =
  'text-ink-muted transition-transform group-open:rotate-180 motion-reduce:transition-none';

/** The bill lines' box: it scrolls sideways on its own when the column is narrow. */
// i18n-ignore: class names
export const CART_BOX =
  'focus-visible:ring-focus-ring relative -mx-4 min-w-0 overflow-x-auto px-4 outline-none focus-visible:ring-3 sm:-mx-5 sm:px-5';
