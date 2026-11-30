'use client';
// The Settings console's layout and navigation (configuration.md §4.1; TF-UI-03, TB-02: the shared
// console layout): the overview and approvals, then the registry's areas with their groups,
// marking the page open now. Each link is current on its own page only.
import { ConsoleLayout, activeNavId, type ConsoleNavSection } from '@brand/site-ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import type { NavGroup } from '../../../lib/settings';

const item = (href: string, label: string) => ({ id: href, href, label, exact: true });

export function SettingsConsole({
  brand,
  areas,
  settings,
  customise,
  header,
  children,
}: {
  brand: ReactNode;
  areas: { area: string; groups: NavGroup[] }[];
  /** The viewer reads the register (config:read). */
  settings: boolean;
  /** The viewer reads the Customise group (customise:read, adaptability.md §3). */
  customise: boolean;
  header: ReactNode;
  children: ReactNode;
}) {
  const sections: ConsoleNavSection[] = [
    {
      title: 'Console',
      items: [
        ...(settings
          ? [item('/settings', 'Overview and search'), item('/settings/features', 'Features')]
          : []),
        item('/settings/approvals', 'Approvals'),
        ...(settings
          ? [item('/settings/packs', 'Rule packs'), item('/settings/languages', 'Languages')]
          : []),
        ...(customise
          ? [
              item('/settings/customise', 'Customise'),
              item('/settings/versions', 'Versions'),
              item('/settings/packages', 'Configuration packages'),
              item('/settings/documents', 'Document templates'),
              item('/settings/providers', 'Providers'),
              item('/settings/automations', 'Automations'),
              item('/settings/automations/webhooks', 'Webhook endpoints'),
            ]
          : []),
      ],
    },
    ...areas.map(({ area, groups }) => ({
      title: area,
      items: groups.map((group) => item(`/settings/${group.slug}`, group.name)),
    })),
  ];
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
      navLabel="Settings sections"
      menuLabel="Open the menu"
      closeLabel="Close the menu"
      link={Link}
      footer={
        <Link href="/" className="hover:text-ink">
          ← Back to Ops
        </Link>
      }
      header={header}
      // The theme check (e2e/theme.spec.ts) reads the bar by this class.
      headerClassName="shell__bar"
      mainClassName="shell__main"
    >
      {children}
    </ConsoleLayout>
  );
}
