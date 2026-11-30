'use client';
// The staff console's layout (TF-UI-03; TB-02's look, docs/design/re-skin.md): a concrete sidebar
// of grouped links under the ochre rule, the current link a white tab with a steel edge, the header
// and the work area. From `lg` the sidebar stays beside the work; below it the header's
// menu button opens the same navigation in a drawer that traps focus and closes on Escape, a
// click outside or a choice. Server-rendered pages go in as children. An item's count (Seller
// Hub's orders to accept, TF-UI-40) shows at its end, its words for screen readers.
import { Menu as MenuIcon, X } from 'lucide-react';
import { useEffect, useId, useState, type ReactNode } from 'react';
import {
  Button as AriaButton,
  Dialog as AriaDialog,
  Modal as AriaModal,
  ModalOverlay,
} from 'react-aria-components';
import { cn, focusRingNative } from '../primitives/cn';
import { focusRing } from '../primitives/utils';
import { NavBadge, navName, PlainLink, type ChromeLinkComponent, type ChromeNavItem } from './nav';

export interface ConsoleNavSection {
  title: string;
  items: readonly ChromeNavItem[];
}

export interface ConsoleSidebarProps {
  brand: ReactNode;
  sections: readonly ConsoleNavSection[];
  activeId?: string | undefined;
  /** The navigation's accessible name ("Ops modules"). */
  navLabel: string;
  link?: ChromeLinkComponent;
  /** Under the navigation: the environment, a version. */
  footer?: ReactNode;
  /** Called when a link is chosen (the drawer closes). */
  onNavigate?: () => void;
}

/** The sidebar's contents: the brand, the sections (each list named by its title), the footer. */
export function ConsoleSidebar({
  brand,
  sections,
  activeId,
  navLabel,
  link: Link = PlainLink,
  footer,
  onNavigate,
}: ConsoleSidebarProps) {
  const idBase = useId();
  return (
    <>
      <div className="border-border-strong flex h-15 shrink-0 items-center border-b px-5">
        {brand}
      </div>
      <nav aria-label={navLabel} className="min-h-0 flex-1 overflow-y-auto px-3 py-5">
        {sections
          .filter((section) => section.items.length > 0)
          .map((section, index) => (
            <div key={section.title} className="mb-5 last:mb-0">
              <p
                id={`${idBase}-${index}`}
                className="text-ink-muted mb-1.5 px-3 text-xs font-semibold tracking-wider uppercase"
              >
                {section.title}
              </p>
              <ul aria-labelledby={`${idBase}-${index}`} className="flex flex-col gap-0.5">
                {section.items.map((item) => {
                  const isCurrent = item.id === activeId;
                  return (
                    <li key={item.id}>
                      <Link
                        href={item.href}
                        aria-current={isCurrent ? 'page' : undefined}
                        aria-label={navName(item)}
                        {...(onNavigate ? { onClick: onNavigate } : {})}
                        className={cn(
                          'rounded-e-control flex min-h-10 items-center gap-3 border-s-3 px-3 py-2 text-sm transition-colors motion-reduce:transition-none [&_svg]:size-4 [&_svg]:shrink-0',
                          isCurrent
                            ? 'border-brand bg-surface text-brand-ink font-semibold shadow-xs'
                            : 'text-ink-muted hover:bg-surface hover:text-ink border-transparent font-medium',
                          focusRingNative,
                          'focus-visible:ring-offset-surface-sunken',
                        )}
                      >
                        {item.icon ? <span aria-hidden="true">{item.icon}</span> : null}
                        <span className="min-w-0 flex-1">{item.label}</span>
                        <NavBadge badge={item.badge} />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
      </nav>
      {footer ? (
        <div className="border-border-strong text-ink-muted shrink-0 border-t px-5 py-3 text-xs">
          {footer}
        </div>
      ) : null}
    </>
  );
}

export interface ConsoleLayoutProps extends Omit<ConsoleSidebarProps, 'onNavigate'> {
  /** The header's contents: the search, the person, the theme and signing out. */
  header: ReactNode;
  /** The menu button's name ("Open the menu") and the drawer's close button's ("Close"). */
  menuLabel: string;
  closeLabel: string;
  headerClassName?: string;
  mainClassName?: string;
  children: ReactNode;
}

export function ConsoleLayout({
  header,
  menuLabel,
  closeLabel,
  headerClassName,
  mainClassName,
  children,
  ...sidebar
}: ConsoleLayoutProps) {
  const [isOpen, setOpen] = useState(false);
  // The drawer is for narrow screens: from `lg` the sidebar shows, so an open drawer closes.
  useEffect(() => {
    const wide = window.matchMedia('(min-width: 64rem)');
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) setOpen(false);
    };
    wide.addEventListener('change', onChange);
    return () => wide.removeEventListener('change', onChange);
  }, []);
  return (
    <div className="bg-page flex min-h-dvh">
      <aside
        data-ds
        className="border-border-strong border-t-highlight bg-surface-sunken sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-e border-t-4 lg:flex"
      >
        <ConsoleSidebar {...sidebar} />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header
          data-ds
          className={cn(
            'ds-chrome-console border-border border-t-highlight bg-surface sticky top-0 z-30 flex h-16 shrink-0 items-center gap-3 border-t-4 border-b px-4 md:px-6',
            headerClassName,
          )}
        >
          <AriaButton
            aria-label={menuLabel}
            onPress={() => setOpen(true)}
            className={cn(
              'rounded-control border-border-strong text-ink data-hovered:bg-surface-sunken grid size-10 shrink-0 cursor-pointer place-items-center border lg:hidden',
              focusRing,
            )}
          >
            <MenuIcon aria-hidden className="size-5" />
          </AriaButton>
          {header}
        </header>
        <main id="main" tabIndex={-1} className={cn('min-w-0 flex-1 outline-none', mainClassName)}>
          {children}
        </main>
      </div>
      <ModalOverlay
        data-ds
        isOpen={isOpen}
        onOpenChange={setOpen}
        isDismissable
        className="ds-overlay bg-ink/40 fixed inset-0 z-50 lg:hidden"
      >
        <AriaModal className="ds-drawer border-t-highlight bg-surface-sunken shadow-overlay fixed inset-y-0 start-0 flex w-72 max-w-[85vw] flex-col border-t-4 outline-none">
          <AriaDialog aria-label={sidebar.navLabel} className="flex h-full flex-col outline-none">
            <AriaButton
              aria-label={closeLabel}
              onPress={() => setOpen(false)}
              className={cn(
                'text-ink-muted data-hovered:text-ink absolute end-3 top-3 z-10 grid size-10 cursor-pointer place-items-center rounded-full',
                focusRing,
              )}
            >
              <X aria-hidden className="size-5" />
            </AriaButton>
            <ConsoleSidebar {...sidebar} onNavigate={() => setOpen(false)} />
          </AriaDialog>
        </AriaModal>
      </ModalOverlay>
    </div>
  );
}
