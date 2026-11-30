// Pagination (ADR-0025 D5): pages as links, so a list's page lives in the URL and the server
// renders it (ADR-0025 D2). A server component.
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn, focusRingNative } from './cn';

export interface PaginationLabels {
  nav: string;
  previous: string;
  next: string;
  page: (page: number) => string;
}

export interface PaginationProps {
  page: number;
  totalPages: number;
  /** The URL of a page, keeping the list's other parameters. */
  hrefFor: (page: number) => string;
  /** The landmark's name and the controls' words, in the page's language. */
  labels?: PaginationLabels;
}

const DEFAULT_LABELS: PaginationLabels = {
  nav: 'Pages',
  previous: 'Previous page',
  next: 'Next page',
  page: (page) => `Page ${page}`,
};

/** The pages shown: the first, the last, and one either side of the current, with gaps. */
export function pageWindow(page: number, totalPages: number): Array<number | 'gap'> {
  const shown = new Set([1, totalPages, page - 1, page, page + 1]);
  const pages = [...shown].filter((p) => p >= 1 && p <= totalPages).sort((a, b) => a - b);
  const out: Array<number | 'gap'> = [];
  for (const p of pages) {
    const last = out.at(-1);
    if (typeof last === 'number' && p - last > 1) out.push('gap');
    out.push(p);
  }
  return out;
}

const item = cn(
  'flex min-h-10 min-w-10 items-center justify-center rounded-control px-3 text-sm text-ink hover:bg-surface-sunken',
  focusRingNative,
);

export function Pagination({
  page,
  totalPages,
  hrefFor,
  labels = DEFAULT_LABELS,
}: PaginationProps) {
  if (totalPages <= 1) return null;
  const current = Math.min(Math.max(page, 1), totalPages);
  return (
    <nav data-ds aria-label={labels.nav} className="flex justify-center">
      <ul className="flex flex-wrap items-center gap-1">
        {current > 1 ? (
          <li>
            <a href={hrefFor(current - 1)} rel="prev" className={item}>
              <ChevronLeft aria-hidden className="size-4" />
              <span className="sr-only">{labels.previous}</span>
            </a>
          </li>
        ) : null}
        {pageWindow(current, totalPages).map((p, i) =>
          p === 'gap' ? (
            <li key={`gap-${i}`} aria-hidden className="text-ink-muted px-1">
              …
            </li>
          ) : (
            <li key={p}>
              <a
                href={hrefFor(p)}
                aria-label={labels.page(p)}
                aria-current={p === current ? 'page' : undefined}
                className={cn(
                  item,
                  p === current && 'bg-brand text-on-brand hover:bg-brand-hover font-medium',
                )}
              >
                {p}
              </a>
            </li>
          ),
        )}
        {current < totalPages ? (
          <li>
            <a href={hrefFor(current + 1)} rel="next" className={item}>
              <span className="sr-only">{labels.next}</span>
              <ChevronRight aria-hidden className="size-4" />
            </a>
          </li>
        ) : null}
      </ul>
    </nav>
  );
}
