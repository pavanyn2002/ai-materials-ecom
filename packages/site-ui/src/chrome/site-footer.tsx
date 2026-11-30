// The site's footer (TF-UI-03; TB-02's look, docs/design/re-skin.md): a concrete band under an
// ochre rule. The brand, its line and its contact stand in the first column, the link columns
// beside them from `lg`, and the legal line with the policies closes it. A server component; the
// app supplies the words, the legal identity and any navigation landmark the law asks for (the
// policies on every page). Text is ink or muted ink only: both reach AA on the sunken surface.
import type { ReactNode } from 'react';
import { cn, focusRingNative } from '../primitives/cn';
import { PlainLink, type ChromeLinkComponent } from './nav';

export interface FooterColumn {
  title: string;
  links: readonly { href: string; label: string }[];
}

export interface SiteFooterProps {
  /** The brand, as a link home or as text. */
  brand: ReactNode;
  tagline?: ReactNode;
  /** Under the brand: the email, the phone, the language. */
  contact?: ReactNode;
  columns?: readonly FooterColumn[];
  /** The bottom row: the legal entity, then the policies' navigation. */
  legal?: ReactNode;
  link?: ChromeLinkComponent;
  className?: string;
}

const columnLink = cn(
  'text-ink-muted hover:text-brand-ink flex min-h-9 items-center py-1 text-sm leading-snug underline-offset-4 transition-colors hover:underline motion-reduce:transition-none',
  focusRingNative,
  'focus-visible:ring-offset-surface-sunken',
);

export function SiteFooter({
  brand,
  tagline,
  contact,
  columns = [],
  legal,
  link: Link = PlainLink,
  className,
}: SiteFooterProps) {
  return (
    <footer
      data-ds
      className={cn('border-t-highlight bg-surface-sunken text-ink w-full border-t-4', className)}
    >
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 md:py-10 lg:px-8 lg:py-12">
        <div className="grid gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,5fr)] lg:gap-12">
          <div className="flex min-w-0 flex-col gap-4">
            <div className="font-heading text-ink text-xl font-bold tracking-tight md:text-2xl">
              {brand}
            </div>
            {tagline ? <p className="text-ink-muted max-w-md text-sm">{tagline}</p> : null}
            {contact ? (
              <div className="border-border-strong flex flex-col items-start gap-2 border-s-3 ps-3 text-sm">
                {contact}
              </div>
            ) : null}
          </div>
          {columns.length > 0 ? (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 md:grid-cols-4 md:gap-8">
              {columns.map((column) => (
                <div key={column.title} className="min-w-0">
                  <h2 className="border-border-strong text-ink border-b pb-2 text-xs font-semibold tracking-[0.12em] uppercase">
                    {column.title}
                  </h2>
                  <ul className="mt-2 flex flex-col">
                    {column.links.map((item) => (
                      <li key={item.href}>
                        <Link href={item.href} className={columnLink}>
                          {item.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ) : null}
        </div>
        {legal ? (
          <div className="border-border-strong text-ink-muted mt-8 flex flex-col gap-3 border-t pt-5 text-xs md:mt-10 md:flex-row md:flex-wrap md:items-center md:justify-between md:pt-6 md:text-sm">
            {legal}
          </div>
        ) : null}
      </div>
    </footer>
  );
}
