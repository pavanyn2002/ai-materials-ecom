'use client';
// The account's own sections as a strip under the site's chrome (TF-UI-03), which scrolls sideways
// on a phone. TF-UI-20: the section shown is marked (`aria-current="page"`) and scrolled into the
// middle of the strip, and the strip's edge fades, so a word cut at the edge reads as "more this
// way" rather than as a broken label. A link reached with Tab is centred too, so focus never sits
// under the faded edge or past the strip's end (TF-UI-50, WCAG 2.4.11). The inbox link is a server
// component (its unread count streams in), handed in as a slot.
import { activeNavId, cn } from '@brand/site-ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, type FocusEvent, type ReactNode } from 'react';

export interface AccountStripItem {
  id: string;
  href: string;
  label: string;
}

export interface AccountStripProps {
  label: string;
  /** The sections in order; the one whose id is `slotId` renders `slot` in its place. */
  items: readonly AccountStripItem[];
  slotId: string;
  slot: ReactNode;
}

// i18n-ignore: class names
const LINK =
  'outline-none focus-visible:ring-3 focus-visible:ring-focus-ring aria-[current=page]:bg-brand-soft aria-[current=page]:font-semibold aria-[current=page]:text-brand-ink';

/** Scrolls the strip so `link` sits in its middle; the page itself never scrolls for it. */
function centre(strip: HTMLElement, link: HTMLElement) {
  strip.scrollLeft = link.offsetLeft - (strip.clientWidth - link.offsetWidth) / 2;
}

export function AccountStrip({ label, items, slotId, slot }: AccountStripProps) {
  const pathname = usePathname();
  const current = activeNavId(items, pathname);
  const nav = useRef<HTMLElement>(null);

  // The current section in the middle of the strip; the page itself never scrolls for it.
  useEffect(() => {
    const strip = nav.current;
    const link = strip?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!strip || !link) return;
    centre(strip, link);
  }, [current]);

  const centreFocused = (event: FocusEvent<HTMLElement>) => {
    if (event.target instanceof HTMLAnchorElement) centre(event.currentTarget, event.target);
  };

  return (
    <nav
      ref={nav}
      aria-label={label}
      onFocus={centreFocused}
      className={cn(
        'relative flex min-w-0 flex-1 [scrollbar-width:thin] gap-1 overflow-x-auto pe-8',
        '[mask-image:linear-gradient(to_right,black_calc(100%-2.5rem),transparent)]',
        // Every link, the inbox's in its slot too.
        '[&_a]:rounded-full [&_a]:px-3 [&_a]:py-1.5 [&_a]:text-sm [&_a]:font-medium [&_a]:whitespace-nowrap [&_a]:text-ink-muted [&_a:hover]:bg-surface-sunken [&_a:hover]:text-ink',
      )}
    >
      {items.map((item) =>
        item.id === slotId ? (
          <span key={item.id} className="contents">
            {slot}
          </span>
        ) : (
          <Link
            key={item.id}
            href={item.href}
            aria-current={item.id === current ? 'page' : undefined}
            className={LINK}
          >
            {item.label}
          </Link>
        ),
      )}
    </nav>
  );
}
