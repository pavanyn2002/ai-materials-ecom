'use client';
// The site chrome's client half (TF-UI-03; TB-02): @brand/site-ui's navigation bar, bottom bar and
// menus, given Next's links. The server frame (site-chrome.tsx) decides the items and their words;
// here each bar learns the current page from the path. A menu item loads its page (a menu is
// opened rarely). Signing out from the account menu submits the same server action the account
// area's button does.
import {
  FloatingAction,
  MobileBottomBar,
  ProfileMenu,
  SiteNav,
  activeNavId,
  type ChromeMenuItem,
  type ChromeNavItem,
} from '@brand/site-ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useRef } from 'react';
import { signOut } from '../app/account/sign-in/actions';
import { SIGN_OUT } from './chrome-ids';

interface NavProps {
  items: readonly ChromeNavItem[];
  label: string;
}

/** The current item: none outside a page request (a unit test renders the frame without one). */
function useActiveId(items: readonly ChromeNavItem[]): string | undefined {
  const path: string | null = usePathname();
  return path === null ? undefined : activeNavId(items, path);
}

export function SiteNavBar({
  items,
  label,
  more,
}: NavProps & { more?: { label: string; items: readonly ChromeNavItem[] } }) {
  return (
    <SiteNav items={items} activeId={useActiveId(items)} label={label} more={more} link={Link} />
  );
}

export function SiteBottomBar({ items, label }: NavProps) {
  return <MobileBottomBar items={items} activeId={useActiveId(items)} label={label} link={Link} />;
}

interface MenuProps {
  items: readonly ChromeMenuItem[];
  label: string;
}

export function SiteProfileMenu({ items, label }: MenuProps) {
  const form = useRef<HTMLFormElement>(null);
  return (
    <>
      <ProfileMenu
        label={label}
        items={items}
        className="hidden md:grid"
        onAction={(id) => {
          if (id === SIGN_OUT) form.current?.requestSubmit();
        }}
      />
      <form ref={form} action={signOut} hidden />
    </>
  );
}

export function SiteFloatingAction({ items, label }: MenuProps) {
  return <FloatingAction label={label} items={items} />;
}
