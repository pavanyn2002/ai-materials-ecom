'use client';
// The interactive parts of the shell: the console layout (TF-UI-03, TB-02) with navigation
// that knows the current page, the global search box (press `/` to focus it), and the toast
// provider every page can use.
import { ToastProvider } from '@brand/ui';
import { ConsoleLayout, SearchBar, activeNavId, type ConsoleNavSection } from '@brand/site-ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Suspense, useEffect, type ReactNode } from 'react';
import { KeptInput } from './kept-input';
import { SECTIONS, type OpsModule } from '../modules';

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      {/* What was typed into a refused form goes back into it (lib/kept-input.ts). */}
      <Suspense fallback={null}>
        <KeptInput />
      </Suspense>
      {children}
    </ToastProvider>
  );
}

/** The modules the staff member may open, grouped as the sidebar shows them. */
function sectionsOf(modules: readonly Pick<OpsModule, 'key' | 'label' | 'href' | 'section'>[]) {
  return SECTIONS.map((section): ConsoleNavSection => ({
    title: section,
    items: modules
      .filter((module) => module.section === section)
      .map((module) => ({ id: module.key, href: module.href, label: module.label })),
  }));
}

export function OpsConsole({
  brand,
  modules,
  environment,
  header,
  children,
}: {
  brand: ReactNode;
  modules: readonly Pick<OpsModule, 'key' | 'label' | 'href' | 'section'>[];
  environment: string;
  header: ReactNode;
  children: ReactNode;
}) {
  const sections = sectionsOf(modules);
  const path: string | null = usePathname();
  const activeId =
    path === null
      ? undefined
      : activeNavId(
          sections.flatMap((section) => section.items),
          path,
        );
  return (
    <ConsoleLayout
      brand={brand}
      sections={sections}
      activeId={activeId}
      navLabel="Ops modules"
      menuLabel="Open the menu"
      closeLabel="Close the menu"
      link={Link}
      footer={<p>Environment: {environment}</p>}
      header={header}
      // The theme check (e2e/theme.spec.ts) reads the bar by this class.
      headerClassName="shell__bar"
      mainClassName="shell__main"
    >
      {children}
    </ConsoleLayout>
  );
}

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

const SEARCH_ID = 'global-search';

export function SearchBox({ initial = '' }: { initial?: string }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '/' || typing(event.target)) return;
      event.preventDefault();
      document.getElementById(SEARCH_ID)?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  return (
    <SearchBar
      action="/search"
      id={SEARCH_ID}
      label="Search users and organisations"
      placeholder="Search users and organisations   ( / )"
      defaultValue={initial}
      className="max-w-md flex-1"
    />
  );
}
