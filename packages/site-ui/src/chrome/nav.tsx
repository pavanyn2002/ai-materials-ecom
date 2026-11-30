// The chrome's navigation model (TF-UI-03; ADR-0025 D4: the chrome is product-specific). Plain data, so a
// server component builds the items and hands them to the navigation bars. No React Aria and no
// hooks here: a server component may import this module.
import type { ComponentType, MouseEventHandler, ReactNode } from 'react';
import { cn } from '../primitives/cn';

export interface ChromeNavItem {
  /** Stable id; the current item is matched by it. */
  id: string;
  href: string;
  label: string;
  /** A decorative icon element (`<House />`); hidden from assistive technology. */
  icon?: ReactNode;
  /** Only this exact path makes it current (a home link), not the paths under it. */
  exact?: boolean;
  /** Other paths that belong to it: Pro's Jobs also covers `/projects` and `/calendar`. */
  also?: readonly string[];
  /** A count shown on it: `text` for the eye, `label` ("3 unread") for screen readers. */
  badge?: { text: string; label: string } | undefined;
}

/** What a chrome link is given. Next's `Link` takes these, so an app passes it for routing. */
export interface ChromeLinkProps {
  href: string;
  className?: string;
  children?: ReactNode;
  'aria-current'?: 'page';
  'aria-label'?: string;
  onClick?: MouseEventHandler<HTMLAnchorElement>;
}

export type ChromeLinkComponent = ComponentType<ChromeLinkProps>;

/** The default link: a plain anchor, a full page load. */
export function PlainLink(props: ChromeLinkProps) {
  return <a {...props} />;
}

const pathOf = (href: string) => href.split(/[?#]/, 1)[0] || '/';

/** Whether `path` is `prefix` or a page under it. `/` covers only itself. */
function covers(prefix: string, path: string, exact: boolean): boolean {
  if (path === prefix) return true;
  if (exact || prefix === '/') return false;
  return path.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`);
}

/**
 * The id of the item the path belongs to: the longest matching path wins; none when none matches.
 * A link to a section of a page (`/#how`) is never the current page.
 */
export function activeNavId(
  items: readonly Pick<ChromeNavItem, 'id' | 'href' | 'exact' | 'also'>[],
  pathname: string,
): string | undefined {
  const path = pathOf(pathname);
  let best: string | undefined;
  let bestLength = -1;
  for (const item of items) {
    if (item.href.includes('#')) continue;
    const own = pathOf(item.href);
    const candidates: [string, boolean][] = [
      [own, item.exact ?? false],
      ...(item.also ?? []).map((prefix): [string, boolean] => [prefix, false]),
    ];
    for (const [prefix, exact] of candidates) {
      if (prefix.length > bestLength && covers(prefix, path, exact)) {
        best = item.id;
        bestLength = prefix.length;
      }
    }
  }
  return best;
}

/**
 * A nav item's accessible name when it carries a count ("Orders, 3 to accept"), set on the link as
 * its `aria-label`; undefined without a count, so the link is named by its text. Words in an
 * `sr-only` span are not enough: an absolutely positioned span is a block to the name computation,
 * which pads it with spaces ("Orders , 3 to accept").
 */
export function navName(item: Pick<ChromeNavItem, 'label' | 'badge'>): string | undefined {
  return item.badge ? `${item.label}, ${item.badge.label}` : undefined;
}

/** A count on a nav item, for the eye only: the link's `navName` says it in words. */
export function NavBadge({
  badge,
  className,
}: {
  badge: ChromeNavItem['badge'];
  className?: string;
}) {
  if (!badge) return null;
  return (
    <span
      aria-hidden="true"
      className={cn(
        'bg-signal text-on-signal min-w-4.5 rounded-full px-1 text-center text-[0.625rem] leading-4.5 font-semibold',
        className,
      )}
    >
      {badge.text}
    </span>
  );
}
