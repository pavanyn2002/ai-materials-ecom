// The Settings console (configuration.md §4.1, Q2; TF-UI-03: the admin's console layout):
// its own navigation, generated from the registry's groups, beside the Ops shell rather than
// inside it. Staff sign in as for Ops;
// config:read opens it. Changing a key needs that key's own permission, checked per form. Staff who
// read only the Customise group (customise:read, adaptability.md §3) see Customise and Approvals
// alone: every other settings page sends them to Customise (`requireSettingsReader`). Any other
// staff member sees Approvals alone (their approval steps, requests and delegations, R3-27).
import type { Metadata } from 'next';
import { SearchBar } from '@brand/site-ui';
import { Suspense, type ReactNode } from 'react';
import { ConsoleBrand, ConsoleUser } from '../../../components/console-user';
import { KeptInput } from '../../../components/kept-input';
import { can, requireStaff, themePreference } from '../../../lib/server';
import { areasOf } from '../../../lib/settings';
import { registry } from './data';
import { SettingsConsole } from './settings-nav';
import { runtimeBrand } from '../../../lib/brand';

export const metadata: Metadata = { title: { template: '%s · Settings', default: 'Settings' } };

export default async function SettingsLayout({ children }: { children: ReactNode }) {
  const brand = await runtimeBrand();
  const staff = await requireStaff();
  const readsSettings = can(staff, 'config:read');
  const readsCustomise = can(staff, 'customise:read');
  const { definitions } = readsSettings ? await registry(staff.token) : { definitions: [] };
  return (
    <>
      {/* What was typed into a refused form goes back into it (lib/kept-input.ts). */}
      <Suspense fallback={null}>
        <KeptInput />
      </Suspense>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <SettingsConsole
        brand={<ConsoleBrand href="/settings" product={brand.names.product} area="Settings" />}
        areas={areasOf(definitions)}
        settings={readsSettings}
        customise={readsCustomise}
        header={
          <>
            {readsSettings ? (
              <SearchBar
                action="/settings"
                id="settings-search"
                label="Search settings"
                placeholder="Search settings by name, key or help"
                maxLength={100}
                className="hidden max-w-md flex-1 sm:flex"
              />
            ) : null}
            <ConsoleUser
              name={staff.displayName ?? 'Staff'}
              roles={staff.roles}
              userId={staff.userId}
              theme={await themePreference()}
            />
          </>
        }
      >
        {children}
      </SettingsConsole>
    </>
  );
}
