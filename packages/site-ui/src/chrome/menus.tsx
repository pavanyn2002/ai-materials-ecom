'use client';
// The chrome's menus (TF-UI-03; TB-02's look): the account menu in the header and the phone's
// floating action. On React Aria: the menus take arrow keys and typeahead, Escape and a click
// outside close them, and focus returns to the button that opened them. (The right dock's panel
// went with the docks: its places sit behind the navigation bar's "More", site-nav.tsx.)
import { MessageCircle, User } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button as AriaButton, Menu, MenuItem, MenuTrigger } from 'react-aria-components';
import { cn } from '../primitives/cn';
import { Popover } from '../primitives/select';
import { focusRing } from '../primitives/utils';

export interface ChromeMenuItem {
  id: string;
  label: string;
  /** A page to open; without it the item is an action, reported through `onAction`. */
  href?: string;
  /** Opens in a new tab (WhatsApp, a map); `tel:` and `mailto:` need no new tab. */
  isExternal?: boolean;
  icon?: ReactNode;
  /** A count beside the label, with its words for screen readers ("2 unread"). */
  badge?: { text: string; label: string } | undefined;
}

interface MenuListProps {
  items: readonly ChromeMenuItem[];
  onAction?: ((id: string) => void) | undefined;
}

function MenuList({ items, onAction }: MenuListProps) {
  return (
    <Menu className="outline-none" onAction={(key) => onAction?.(String(key))}>
      {items.map((item) => (
        <MenuItem
          key={item.id}
          id={item.id}
          textValue={item.label}
          aria-label={item.badge ? `${item.label}, ${item.badge.label}` : undefined}
          {...(item.href ? { href: item.href } : {})}
          {...(item.isExternal ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
          className="rounded-control text-ink data-focused:bg-surface-sunken flex min-h-11 cursor-pointer items-center gap-3 px-3 text-sm font-medium outline-none [&_svg]:size-5"
        >
          {item.icon ? (
            <span aria-hidden="true" className="text-brand-ink">
              {item.icon}
            </span>
          ) : null}
          <span className="flex-1">{item.label}</span>
          {item.badge ? (
            <span
              aria-hidden="true"
              className="bg-signal text-on-signal min-w-4.5 rounded-full px-1 text-center text-[0.625rem] leading-4.5 font-bold"
            >
              {item.badge.text}
            </span>
          ) : null}
        </MenuItem>
      ))}
    </Menu>
  );
}

export interface ProfileMenuProps extends MenuListProps {
  /** The button's accessible name ("Your account"). */
  label: string;
  /** The button's face; a person by default (a building suits a business). */
  avatar?: ReactNode;
  className?: string;
}

/** The account button in the header and its menu. */
export function ProfileMenu({ label, avatar, items, onAction, className }: ProfileMenuProps) {
  return (
    <MenuTrigger>
      <AriaButton
        data-ds
        aria-label={label}
        className={cn(
          'rounded-control border-border-strong bg-surface text-ink data-hovered:bg-surface-sunken data-pressed:bg-surface-sunken grid size-10 shrink-0 cursor-pointer place-items-center border transition-colors motion-reduce:transition-none [&_svg]:size-5',
          focusRing,
          className,
        )}
      >
        {avatar ?? <User aria-hidden />}
      </AriaButton>
      <Popover placement="bottom end" className="w-60 py-2">
        <MenuList items={items} onAction={onAction} />
      </Popover>
    </MenuTrigger>
  );
}

export interface FloatingActionProps extends MenuListProps {
  /** The button's accessible name ("Talk to us"). */
  label: string;
  icon?: ReactNode;
  className?: string;
}

/** The phone's floating button above the bottom bar, and its short menu of ways to reach us. */
export function FloatingAction({ label, icon, items, onAction, className }: FloatingActionProps) {
  return (
    <div
      data-ds
      className={cn(
        'fixed end-3 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-40 md:hidden',
        className,
      )}
    >
      <MenuTrigger>
        <AriaButton
          aria-label={label}
          className={cn(
            'rounded-container bg-signal text-on-signal shadow-overlay data-hovered:bg-signal-hover grid size-13 cursor-pointer place-items-center [&_svg]:size-6',
            focusRing,
          )}
        >
          {icon ?? <MessageCircle aria-hidden />}
        </AriaButton>
        <Popover placement="top end" className="w-56 py-2">
          <MenuList items={items} onAction={onAction} />
        </Popover>
      </MenuTrigger>
    </div>
  );
}
