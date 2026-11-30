// The site's navigation (TB-02, docs/design/re-skin.md): from `md`, a bar of text links under the
// header, the current one marked in words (`aria-current`) and with a steel rule beneath it, plus a
// "More" disclosure for the places that do not need a tab; below `md`, the bottom bar at the thumb.
// They replace the docks and their travelling indicator. No hooks: the app decides the items and
// the current one (`activeNavId` over its path) and passes its router's link, so a server or a
// client component may render them.
import type { ReactNode } from 'react';
import { cn } from '../primitives/cn';
import { MenuDisclosure } from './site-header';
import { NavBadge, navName, PlainLink, type ChromeLinkComponent, type ChromeNavItem } from './nav';

export interface SiteNavProps {
  items: readonly ChromeNavItem[];
  /** The current item's id; none when the page is not one of them. */
  activeId?: string | undefined;
  /** The navigation's accessible name ("Main"). */
  label: string;
  /** Places behind a "More" disclosure at the bar's end, with its word. */
  more?: { label: string; items: readonly ChromeNavItem[] } | undefined;
  /** At the bar's end after "More": the switch to the other app, the person's role. */
  end?: ReactNode;
  link?: ChromeLinkComponent;
  className?: string;
}

/**
 * The bar of links under the header, from `md`. A long list (or a long language) scrolls inside the
 * bar, never the page; the ring of a focused link is drawn inside it so the scroll box cannot clip
 * it.
 */
export function SiteNav({
  items,
  activeId,
  label,
  more,
  end,
  link: Link = PlainLink,
  className,
}: SiteNavProps) {
  return (
    <div data-ds className={cn('border-border bg-surface hidden h-11 border-b md:flex', className)}>
      <nav aria-label={label} className="min-w-0 flex-1 [scrollbar-width:thin] overflow-x-auto">
        <ul className="flex h-full items-stretch gap-1 px-2 md:px-3">
          {items.map((item) => {
            const isCurrent = item.id === activeId;
            return (
              <li key={item.id} className="flex">
                <Link
                  href={item.href}
                  aria-current={isCurrent ? 'page' : undefined}
                  aria-label={navName(item)}
                  className={cn(
                    'flex items-center gap-2 border-y-3 border-transparent px-3 text-sm whitespace-nowrap transition-colors motion-reduce:transition-none [&_svg]:size-4 [&_svg]:shrink-0',
                    isCurrent
                      ? 'border-b-brand text-brand-ink font-semibold'
                      : 'text-ink-muted hover:border-b-border-strong hover:text-ink font-medium',
                    'focus-visible:ring-focus-ring outline-none focus-visible:ring-3 focus-visible:ring-inset',
                  )}
                >
                  {item.icon ? <span aria-hidden="true">{item.icon}</span> : null}
                  {item.label}
                  <NavBadge badge={item.badge} />
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      {more && more.items.length > 0 ? (
        <MenuDisclosure
          label={more.label}
          navLabel={more.label}
          items={more.items}
          link={Link}
          variant="more"
          className="shrink-0 self-center pe-3"
        />
      ) : null}
      {end ? <div className="flex shrink-0 items-center pe-3">{end}</div> : null}
    </div>
  );
}

export interface MobileBottomBarProps {
  items: readonly ChromeNavItem[];
  activeId?: string | undefined;
  /** The navigation's accessible name. */
  label: string;
  link?: ChromeLinkComponent;
  className?: string;
}

/** The bar at the thumb, below `md`: up to five places, the current one ruled above in steel. */
export function MobileBottomBar({
  items,
  activeId,
  label,
  link: Link = PlainLink,
  className,
}: MobileBottomBarProps) {
  return (
    <nav
      data-ds
      aria-label={label}
      className={cn(
        'border-border bg-surface fixed inset-x-0 bottom-0 z-40 border-t pb-[env(safe-area-inset-bottom)] md:hidden',
        className,
      )}
    >
      <ul
        className="grid h-18"
        style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
      >
        {items.map((item) => {
          const isCurrent = item.id === activeId;
          return (
            <li key={item.id} className="min-w-0">
              <Link
                href={item.href}
                aria-current={isCurrent ? 'page' : undefined}
                aria-label={navName(item)}
                className={cn(
                  'relative flex h-full w-full flex-col items-center justify-center gap-1 border-t-3 px-1 text-[0.6875rem] leading-none [&_svg]:size-6',
                  isCurrent
                    ? 'border-brand bg-brand-soft text-brand-ink font-semibold'
                    : 'text-ink-muted hover:text-ink border-transparent font-medium',
                  'focus-visible:ring-focus-ring outline-none focus-visible:ring-3 focus-visible:ring-inset',
                )}
              >
                <span aria-hidden="true">{item.icon}</span>
                <span className="max-w-full truncate">{item.label}</span>
                {/* Drawn on the icon; the link's name says it ("Inbox, 3 unread"). */}
                <NavBadge badge={item.badge} className="absolute start-1/2 top-2 ms-1.5" />
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
