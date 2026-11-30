// Parts the public reading and place pages share in the site's look (TF-UI-40): running text a page
// does not mark up itself (a policy's sections, the self-audit), its section headings, terms with
// their meanings, a grid of place links, the wall with its missing tile (not found, offline), and
// the trade pages' ticks and offer card. Server components and class names only; each block that
// renders is a `data-ds` root. They hold no words of their own.
import { cn } from '@brand/site-ui';
import Link from 'next/link';
import type { ReactNode } from 'react';

/**
 * Running text whose paragraphs, lists, links, quotes, pictures and code come as plain elements (a
 * policy's sections, the CMS's rich text): the reading measure, and headings, list markers, quotes
 * and link underlines back in the brand's colours. An `h2` reads as `READING_H2`. The layout (a
 * column with its gaps) is the page's, or `PROSE_FLOW`'s.
 */
// i18n-ignore: class names
export const PROSE =
  'text-ink max-w-prose min-w-0 text-base leading-relaxed [&_a]:text-brand-ink [&_a]:font-medium [&_a]:underline [&_a]:underline-offset-4 [&_a:hover]:no-underline [&_blockquote]:border-brand [&_blockquote]:font-heading [&_blockquote]:border-l-[3px] [&_blockquote]:pl-5 [&_blockquote]:text-xl [&_code]:font-mono [&_code]:text-[0.9em] [&_em]:italic [&_h2]:font-heading [&_h2]:text-ink [&_h2]:text-2xl [&_h2]:leading-tight [&_h2]:font-bold [&_h2]:tracking-tight [&_h2]:text-balance sm:[&_h2]:text-3xl [&_h3]:font-heading [&_h3]:mt-2 [&_h3]:text-lg [&_h3]:font-semibold [&_h4]:font-semibold [&_hr]:border-border [&_img]:h-auto [&_img]:max-w-full [&_img]:rounded-md [&_li+li]:mt-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_s]:line-through [&_strong]:font-semibold [&_u]:underline [&_ul]:list-disc [&_ul]:pl-5';

/**
 * Running text that brings no layout of its own (the CMS's rich text, Ops' paragraphs): `PROSE`
 * in a column, a heading further from what it follows than from what it leads. A `data-ds` root.
 */
// i18n-ignore: class names
export const PROSE_FLOW = cn(PROSE, 'flex flex-col gap-4 [&>h2]:mt-6 [&>h3]:mt-4');

/** A reading page's section heading (a policy's, the self-audit's), in Poppins. */
// i18n-ignore: class names
export const READING_H2 =
  'font-heading text-ink text-2xl leading-tight font-bold tracking-tight text-balance sm:text-3xl';

/** Terms with their meanings, ruled on the left in the brand's colour. */
// i18n-ignore: class names
export const TERMS = {
  list: 'border-brand flex flex-col gap-3 border-l-[3px] pl-5',
  term: 'text-ink font-semibold',
  meaning: 'text-ink-muted',
} as const;

/** A row of tiles on their grout, one missing (the page not found, the page not stored). */
// i18n-ignore: class names
export const TILE_WALL =
  'bg-border grid w-fit grid-cols-[repeat(4,3.5rem)] gap-1 rounded-md p-1 [&>.swatch]:block [&>.swatch]:aspect-square [&>.swatch]:rounded-[3px]';

/** The missing tile: a dashed outline still to be laid. */
// i18n-ignore: class names
export const TILE_GAP =
  'border-border-strong bg-page aspect-square rounded-[3px] border-2 border-dashed';

/** Places or services to go on to, as a grid of 44 px links: one column on a phone. */
export function LinkGrid({
  links,
  label,
  className,
}: {
  links: readonly { key: string; href: string; label: string }[];
  /** The list's name when no heading labels it. */
  label?: string;
  className?: string;
}) {
  return (
    <ul
      data-ds
      aria-label={label}
      className={cn('grid grid-cols-1 gap-2 min-[420px]:grid-cols-2 lg:grid-cols-3', className)}
    >
      {links.map((link) => (
        <li key={link.key} className="min-w-0">
          <Link
            href={link.href}
            className="flex min-h-11 items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-2 text-sm font-medium text-ink shadow-xs outline-none hover:border-border-strong hover:text-brand-ink focus-visible:ring-3 focus-visible:ring-focus-ring"
          >
            <span className="min-w-0 [overflow-wrap:anywhere]">{link.label}</span>
            <span className="shrink-0 text-ink-subtle" aria-hidden="true">
              →
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Short facts, each after a tick in the success colour. */
export function Checklist({ items }: { items: readonly ReactNode[] }) {
  return (
    <ul data-ds className="flex flex-col gap-3">
      {items.map((item, i) => (
        <li key={i} className="flex items-start gap-3 text-base leading-relaxed text-ink">
          <span
            className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-success-bg text-xs text-success-fg"
            aria-hidden="true"
          >
            ✓
          </span>
          <span className="min-w-0">{item}</span>
        </li>
      ))}
    </ul>
  );
}

/** A white card on the cream page: the offer, its words and its action. */
export function OfferCard({
  id,
  title,
  children,
}: {
  /** With a title: its heading's id, which names the card. */
  id?: string;
  title?: ReactNode;
  children: ReactNode;
}) {
  const Box = title ? 'section' : 'div';
  return (
    <Box
      data-ds
      aria-labelledby={title ? id : undefined}
      className="flex max-w-3xl min-w-0 flex-col items-start gap-5 rounded-2xl border border-border bg-surface p-6 shadow-sm sm:p-8"
    >
      {title ? (
        <h2 id={id} className="font-heading text-2xl font-bold tracking-tight text-ink">
          {title}
        </h2>
      ) : null}
      {children}
    </Box>
  );
}
