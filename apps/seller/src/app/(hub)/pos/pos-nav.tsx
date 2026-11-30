// The counter's pages in Seller Hub (seller-pos.md §4): the tablet itself opens as a full page.
// In the app's look (TF-UI-40): the counter's one action, then its pages as pills that wrap on a
// phone, the one shown marked for the eye and for screen readers.
import Link from 'next/link';
import { cn, hubCta } from '../../../components/ds';

const PAGES = [
  { href: '/pos/day-end', label: 'Day-end' },
  { href: '/pos/bills', label: 'Bills' },
  { href: '/pos/credit', label: 'Credit book' },
  { href: '/pos/setup', label: 'Set-up' },
] as const;

/** A counter page's pill: the current one filled in the brand's colour. */
// i18n-ignore: class names
const PILL =
  'focus-visible:ring-focus-ring inline-flex min-h-10 items-center rounded-full px-4 text-sm font-medium outline-none focus-visible:ring-3';

export function PosNav({ current }: { current?: (typeof PAGES)[number]['href'] }) {
  return (
    <nav data-ds aria-label="Counter" className="flex min-w-0 flex-wrap items-center gap-3">
      {/* A full page load: the counter is its own app shell, kept by the service worker. */}
      <a className={hubCta('brand', 'md')} href="/pos">
        Open the counter
      </a>
      <div className="flex min-w-0 flex-wrap gap-1 rounded-3xl border border-border bg-surface p-1">
        {PAGES.map((page) => (
          <Link
            key={page.href}
            href={page.href}
            aria-current={page.href === current ? 'page' : undefined}
            className={cn(
              PILL,
              page.href === current
                ? 'bg-brand text-on-brand'
                : 'text-ink-muted hover:bg-surface-sunken hover:text-ink',
            )}
          >
            {page.label}
          </Link>
        ))}
      </div>
    </nav>
  );
}
