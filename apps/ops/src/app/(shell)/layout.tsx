// The Ops shell (TF-UI-03): the admin's console layout on @brand/site-ui: the sidebar of the
// modules this staff member may open, the header with the search, who is signed in, the theme and
// signing out, and the work area.
import type { ReactNode } from 'react';
import { ConsoleBrand, ConsoleUser } from '../../components/console-user';
import { OpsConsole, Providers, SearchBox } from '../../components/shell';
import { config, edition, requireStaff, themePreference } from '../../lib/server';
import { modulesFor } from '../../modules';
import { runtimeBrand } from '../../lib/brand';

export default async function ShellLayout({ children }: { children: ReactNode }) {
  const brand = await runtimeBrand();
  const [staff, { parts }] = await Promise.all([requireStaff(), edition()]);
  const modules = modulesFor(staff.permissions, parts).map(({ key, label, href, section }) => ({
    key,
    label,
    href,
    section,
  }));
  return (
    <Providers>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <OpsConsole
        brand={<ConsoleBrand href="/" product={brand.names.product} area="Ops" />}
        modules={modules}
        environment={config().APP_ENV}
        header={
          <>
            <SearchBox />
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
      </OpsConsole>
    </Providers>
  );
}
