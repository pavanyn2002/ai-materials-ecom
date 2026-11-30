// The storefront's own blocks in the site's look (TF-UI-40), beside the customer area's
// (components/account/ds.tsx, which holds the next step, the money breakdown and the photos the
// cart, checkout and orders share): the shop's head, white panels, pills that link and filter rows;
// the cart's and an order's layouts and summary; and the boards' wall and tiles. Class names and
// server components on the tokens' roles (ADR-0025), server-safe (no hooks, no server-only
// imports), so client components (the photo search, the boards, the style quiz) use them too. Each
// component is a `data-ds` root; each class sits on an element inside one. They hold no words of
// their own.
import { cn, TEXT_LINK } from '@brand/site-ui';
import Link from 'next/link';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { Eyebrow } from '../public/sections';

/** Two cards a row on a phone, three on a tablet, four on a wide screen. */
// i18n-ignore: class names
export const SHOP_GRID = 'grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-4';

/** A white panel of the shop (the buy box, the specs, the calculator). */
// i18n-ignore: class names
export const PANEL =
  'flex min-w-0 flex-col gap-4 rounded-2xl border border-border bg-surface p-5 shadow-sm sm:p-6';

/** A panel's heading (Poppins). */
// i18n-ignore: class names
export const PANEL_TITLE = 'font-heading text-lg leading-snug font-semibold text-ink sm:text-xl';

/** A muted line of help or detail, in a panel, a summary or under a form. */
// i18n-ignore: class names
export const NOTE = 'text-sm leading-relaxed text-ink-muted';

/** A pill that links (a subcategory, a variant); `aria-current="true"` marks the one shown. */
// i18n-ignore: class names
export const PILL =
  'inline-flex min-h-10 items-center gap-1.5 rounded-full border border-border bg-surface px-4 py-1.5 text-sm font-medium text-ink shadow-xs outline-none hover:border-brand hover:text-brand-ink focus-visible:ring-3 focus-visible:ring-focus-ring aria-[current=true]:border-brand aria-[current=true]:bg-brand-soft aria-[current=true]:font-semibold aria-[current=true]:text-brand-ink';

/** A message that went well (added to the cart, to the sample box). */
// i18n-ignore: class names
export const SUCCESS =
  'rounded-xl border border-success-border bg-success-bg px-3 py-2 text-sm text-success-fg';

/** Why the way on is closed, in words: a warning line. */
// i18n-ignore: class names
export const BLOCKED =
  'rounded-xl border border-warning-border bg-warning-bg px-3 py-2 text-sm text-warning-fg';

/** A filter's choice: the box, its words and, at the end, how many it leaves. */
// i18n-ignore: class names
export const CHECK_ROW =
  'flex min-h-10 cursor-pointer items-center gap-3 rounded-lg px-2 text-sm text-ink hover:bg-surface-sunken has-focus-visible:ring-3 has-focus-visible:ring-focus-ring';

/** The box or radio inside a `CHECK_ROW`, in the brand's colour. */
// i18n-ignore: class names
export const CHECK_INPUT = 'size-4 shrink-0 accent-brand outline-none';

/** A group of filter choices. */
// i18n-ignore: class names
export const FILTER_SET = 'flex min-w-0 flex-col gap-0.5';

/** Its legend. */
// i18n-ignore: class names
export const FILTER_LEGEND =
  'mb-1 px-2 text-xs font-semibold tracking-wide text-ink-muted uppercase';

/** A filter's count: how many results the choice leaves. */
export function Count({ children }: { children?: ReactNode }) {
  return (
    <span data-slot="count" className="ml-auto text-xs text-ink-muted tabular-nums">
      {children}
    </span>
  );
}

/** A shop page's head: the eyebrow, the title (Poppins) and a lede. */
export function ShopHead({
  titleId,
  eyebrow,
  title,
  lede,
  children,
}: {
  /** The title's id, when a section is named by it. */
  titleId?: string;
  eyebrow?: ReactNode;
  title: ReactNode;
  lede?: ReactNode;
  /** The search box under the words. */
  children?: ReactNode;
}) {
  return (
    <header data-ds className="flex max-w-3xl min-w-0 flex-col items-start gap-3">
      {eyebrow ? <Eyebrow>{eyebrow}</Eyebrow> : null}
      <h1
        id={titleId}
        className="font-heading text-3xl leading-tight font-bold tracking-tight text-balance [overflow-wrap:anywhere] text-ink sm:text-4xl"
      >
        {title}
      </h1>
      {lede ? (
        <p
          data-slot="lede"
          className="max-w-2xl text-base leading-relaxed text-pretty text-ink-muted sm:text-lg"
        >
          {lede}
        </p>
      ) : null}
      {children}
    </header>
  );
}

/** Links as a row of pills: subcategories, or the categories of what was found. */
export function PillNav({
  label,
  links,
}: {
  label: string;
  links: readonly { key: string; href: string; label: ReactNode }[];
}) {
  return (
    <nav data-ds aria-label={label}>
      <ul className="flex flex-wrap gap-2">
        {links.map((link) => (
          <li key={link.key}>
            <Link href={link.href} className={PILL}>
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** A muted line of the page's own (a note, a way on). */
export function ShopNote({ className, ...props }: ComponentPropsWithoutRef<'p'>) {
  return (
    <p
      data-ds
      {...props}
      className={cn(
        NOTE,
        '[&_a]:font-semibold [&_a]:text-brand-ink [&_a]:underline [&_a]:underline-offset-4',
        className,
      )}
    />
  );
}

/** A line the visitor should not miss: the service is down, an item is gone. */
export function ShopNotice({ className, ...props }: ComponentPropsWithoutRef<'p'>) {
  return (
    <p
      data-ds
      {...props}
      className={cn(
        'rounded-xl border border-warning-border bg-warning-bg px-4 py-3 text-sm leading-relaxed text-warning-fg',
        className,
      )}
    />
  );
}

/** Nothing to show: a dashed box with the words and a way on. */
export function ShopEmpty({ className, ...props }: ComponentPropsWithoutRef<'p'>) {
  return (
    <p
      data-ds
      data-slot="empty"
      {...props}
      className={cn(
        'rounded-2xl border border-dashed border-border bg-surface p-6 text-center text-sm leading-relaxed text-ink-muted sm:p-8 [&_a]:font-semibold [&_a]:text-brand-ink [&_a]:underline [&_a]:underline-offset-4',
        className,
      )}
    />
  );
}

/** A record's page: the main column, and its details beside it on a wide screen. */
// i18n-ignore: class names
export const MAIN_SIDE =
  'grid grid-cols-[minmax(0,1fr)] gap-6 sm:gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start';

/** One column of `MAIN_SIDE`: its sections one under the other. */
// i18n-ignore: class names
export const COLUMN_STACK = 'grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6';

/** A cart's page: its lines, and the summary beside them on a wide screen. */
// i18n-ignore: class names
export const CART_LAYOUT =
  'grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:items-start';

/** A cart's summary card: what it comes to, then the way on. Put `data-ds` on it. */
// i18n-ignore: class names
export const SUMMARY =
  'flex min-w-0 flex-col gap-4 rounded-container border border-border bg-surface p-5 shadow-raised sm:p-6';

// i18n-ignore: class names
export const SUMMARY_TITLE = 'font-heading text-lg font-semibold text-ink sm:text-xl';

/** A short plain list of papers or money facts, one per line. */
// i18n-ignore: class names
export const PLAIN_ROWS =
  'flex flex-col divide-y divide-border text-sm text-ink [&>li]:py-2 [&>li]:break-words [&>li:first-child]:pt-0 [&>li:last-child]:pb-0';

/** The wall of saved things: two a row on a phone, more as the screen widens. */
// i18n-ignore: class names
export const BOARD_GRID = 'grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4';

/** The wall when each tile holds a form: one a row on a phone, so its fields have room. */
// i18n-ignore: class names
export const FORM_GRID = 'grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3';

/** One thing on a board: its photo, its words, then what can be done with it. */
// i18n-ignore: class names
export const TILE =
  'rounded-container border-border bg-surface flex min-w-0 flex-col gap-2 border p-3 shadow-xs';

/** A tile's title (Poppins). */
// i18n-ignore: class names
export const TILE_TITLE =
  'font-heading text-ink leading-snug font-semibold [overflow-wrap:anywhere]';

/** A tile's quiet line: brand, category, SKU, quantity. */
// i18n-ignore: class names
export const TILE_META = 'text-ink-muted text-sm [overflow-wrap:anywhere]';

/** A button that reads as a text link (remove, undo, close), 40 px tall for a thumb. */
// i18n-ignore: class names
export const LINK_BUTTON = cn(
  TEXT_LINK,
  'focus-visible:ring-focus-ring inline-flex min-h-10 cursor-pointer items-center rounded-sm text-left text-sm outline-none focus-visible:ring-3',
);

/** Words only a screen reader hears (which thing a field or button is for), for `t.rich`. */
export const srOnly = (chunks: ReactNode) => <span className="sr-only">{chunks}</span>;

/** A tile's photo at the swatch's 4:5, or a quiet note on the sunken surface when there is none. */
export function TilePhoto({ src, note }: { src: string | null; note: ReactNode }) {
  return src ? (
    <img
      className="aspect-4/5 w-full rounded-xl bg-surface-sunken object-cover"
      src={src}
      alt=""
      width={320}
      height={400}
      loading="lazy"
    />
  ) : (
    <span className="flex aspect-4/5 w-full items-end rounded-xl bg-surface-sunken p-3">
      <span className="text-xs font-semibold text-ink">{note}</span>
    </span>
  );
}
