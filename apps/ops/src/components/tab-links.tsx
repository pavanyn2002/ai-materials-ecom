// Tabs as links: each is a page or a filter of its own, so the current one is in the URL and a
// screen reader hears it as the current page. In the admin's look (TF-UI-30): the admin's tab
// list, a sunken strip with the current tab raised on white; it scrolls sideways on a phone.
import { cn } from '@brand/site-ui';
import Link from 'next/link';
import { LEGACY_GAP } from './ds';

export interface TabLink {
  key: string;
  label: string;
  href: string;
}

export function TabLinks({
  label,
  tabs,
  current,
}: {
  /** What the tabs choose between, for the navigation landmark. */
  label: string;
  tabs: readonly TabLink[];
  current: string;
}) {
  return (
    <nav
      data-ds
      aria-label={label}
      className={cn('relative max-w-full min-w-0 overflow-x-auto', LEGACY_GAP)}
    >
      <ul className="inline-flex gap-1 rounded-control bg-surface-sunken p-1">
        {tabs.map((tab) => {
          const here = tab.key === current;
          return (
            <li key={tab.key} className="shrink-0">
              <Link
                href={tab.href}
                aria-current={here ? 'page' : undefined}
                className={cn(
                  'inline-flex min-h-8 items-center rounded-sm px-3 text-sm font-medium whitespace-nowrap no-underline outline-none focus-visible:ring-3 focus-visible:ring-focus-ring',
                  here
                    ? 'bg-surface text-ink shadow-xs'
                    : 'text-ink-muted hover:bg-surface hover:text-ink',
                )}
              >
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
