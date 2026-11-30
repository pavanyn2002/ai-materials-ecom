// The site's frame (TF-UI-03; re-skinned in TB-02, docs/design/re-skin.md): an opaque header that
// sticks to the top under an ochre rule, the frame that orders header, navigation bar, content and
// footer, the menu disclosure (the phone's menu, and the navigation bar's "More") and the search
// bar. Server components: no React Aria and no hooks, so they ship no JavaScript; the disclosure's
// light dismissal is a small client enhancement (disclosure-dismiss.tsx).
import { ChevronDown, Menu, Search } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn, focusRingNative } from '../primitives/cn';
import { DisclosureDismiss } from './disclosure-dismiss';
import { PlainLink, type ChromeLinkComponent, type ChromeNavItem } from './nav';

export interface SiteHeaderProps {
  /** The brand: a link home with the mark and the name. */
  brand: ReactNode;
  /** The actions at the end: search, the city, the profile menu. */
  children?: ReactNode;
  className?: string;
}

/**
 * The header: 3.5 rem tall on a phone and 4 rem from `md`, its 4 px ochre rule included, so the
 * pages' scroll padding and sticky rails keep their measures. It sticks rather than floats: no
 * surface is see-through, so nothing scrolls visibly under it.
 */
export function SiteHeader({ brand, children, className }: SiteHeaderProps) {
  return (
    <header
      data-ds
      className={cn(
        'border-border border-t-highlight bg-surface sticky top-0 z-40 flex h-14 items-center gap-2 border-t-4 border-b px-3 md:h-16 md:gap-3 md:px-4',
        className,
      )}
    >
      <div className="flex min-w-0 shrink items-center">{brand}</div>
      <div className="ms-auto flex min-w-0 items-center gap-2 md:gap-3">{children}</div>
    </header>
  );
}

export interface SiteFrameProps {
  header: ReactNode;
  /** The navigation bar under the header (from `md`); it scrolls away with the page. */
  nav?: ReactNode;
  footer?: ReactNode;
  /** The other fixed pieces: the bottom bar, the floating action. */
  overlays?: ReactNode;
  /** A bottom bar shows on phones, so the content ends above it. */
  hasBottomBar?: boolean;
  children: ReactNode;
}

/**
 * A page inside the chrome: the header, the navigation bar, the content and the footer in reading
 * order, ending above the phone's bottom bar. Not a `data-ds` root, so a legacy screen inside keeps
 * its own styles.
 */
export function SiteFrame({
  header,
  nav,
  footer,
  overlays,
  hasBottomBar = false,
  children,
}: SiteFrameProps) {
  return (
    <>
      {header}
      {nav}
      <div className={hasBottomBar ? 'pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-0' : ''}>
        {children}
        {footer}
      </div>
      {overlays}
    </>
  );
}

export interface MenuDisclosureProps {
  /** The visible word on the button ("Menu", "More"). */
  label: string;
  /** The navigation's accessible name inside it. */
  navLabel: string;
  items: readonly ChromeNavItem[];
  link?: ChromeLinkComponent;
  /** `menu` shows the menu icon (the phone's menu); `more` a chevron (the navigation bar's). */
  variant?: 'menu' | 'more';
  className?: string;
}

/**
 * A disclosure that opens without scripts, holding a list of places: the phone's menu, and the
 * navigation bar's "More". With scripts it also closes on Escape, a press outside or a choice.
 */
export function MenuDisclosure({
  label,
  navLabel,
  items,
  link: Link = PlainLink,
  variant = 'menu',
  className,
}: MenuDisclosureProps) {
  return (
    <details data-ds className={cn('group relative', className)}>
      <summary
        className={cn(
          'rounded-control border-border-strong bg-surface text-ink hover:bg-surface-sunken flex h-10 cursor-pointer list-none items-center gap-2 border px-3 text-sm font-medium select-none [&::-webkit-details-marker]:hidden',
          'group-open:border-ink group-open:bg-ink group-open:text-surface',
          focusRingNative,
        )}
      >
        {variant === 'menu' ? <Menu aria-hidden className="size-4" /> : null}
        <span>{label}</span>
        {variant === 'more' ? (
          <ChevronDown
            aria-hidden
            className="size-4 transition-transform group-open:rotate-180 motion-reduce:transition-none"
          />
        ) : null}
      </summary>
      <nav
        aria-label={navLabel}
        className="rounded-container border-border bg-surface shadow-overlay absolute end-0 top-full z-50 mt-2 w-64 max-w-[calc(100vw-1.5rem)] overflow-hidden border py-1"
      >
        <ul>
          {items.map((item) => (
            <li key={item.id}>
              <Link
                href={item.href}
                className={cn(
                  'text-ink hover:bg-surface-sunken hover:border-s-brand flex min-h-11 items-center gap-3 border-s-3 border-transparent px-4 text-sm font-medium [&_svg]:size-5',
                  focusRingNative,
                  'focus-visible:ring-offset-0 focus-visible:ring-inset',
                )}
              >
                {item.icon ? (
                  <span aria-hidden className="text-brand-ink">
                    {item.icon}
                  </span>
                ) : null}
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <DisclosureDismiss />
    </details>
  );
}

export interface SearchBarProps {
  /** Where the form goes (a GET with the query in `name`). */
  action: string;
  /** The input's id, for its label and for a shortcut that focuses it. */
  id: string;
  label: string;
  name?: string;
  placeholder?: string;
  defaultValue?: string;
  maxLength?: number;
  className?: string;
}

/** A search form: works without scripts, and the label is read even when only the icon shows. */
export function SearchBar({
  action,
  id,
  label,
  name = 'q',
  placeholder,
  defaultValue,
  maxLength,
  className,
}: SearchBarProps) {
  return (
    <form
      data-ds
      role="search"
      action={action}
      method="get"
      className={cn('relative flex w-full items-center', className)}
    >
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <Search aria-hidden className="text-ink-muted pointer-events-none absolute start-3 size-4" />
      <input
        id={id}
        name={name}
        type="search"
        defaultValue={defaultValue}
        placeholder={placeholder}
        maxLength={maxLength}
        autoComplete="off"
        className={cn(
          'rounded-control border-border-strong bg-surface text-ink placeholder:text-ink-subtle h-10 w-full border ps-9 pe-3 text-sm',
          focusRingNative,
        )}
      />
    </form>
  );
}
