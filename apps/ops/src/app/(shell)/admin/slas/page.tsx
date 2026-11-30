// SLAs (configuration.md §10 S3): the time limits each part of the platform works to, read from
// the settings tagged sla, each with the setting behind it. In the admin's look (TF-UI-40):
// the head, the limits in a list card.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Alert, CODE, ListCard, OpsHead, Page, ROW_LINK } from '../../../../components/ds';
import { TableScroll } from '../../../../components/kit';
import { can, coreApi, requireStaff, type Staff } from '../../../../lib/server';
import { slaRows, type SlaRow } from '../../../../lib/slas';

export const metadata: Metadata = { title: 'SLAs' };

/**
 * The SLA keys and their values in force, or null when core-api cannot answer: the narrow read for
 * the staff who work to them (projects:read), else the register for who reads settings.
 */
async function load(staff: Staff): Promise<SlaRow[] | null> {
  const api = coreApi(staff.token);
  const opensConsole = can(staff, 'config:read');
  try {
    if (can(staff, 'projects:read')) {
      const { data } = await api.GET('/admin/settings/slas');
      return data ? slaRows(data.definitions, data.settings, opensConsole) : null;
    }
    const [registry, listing] = await Promise.all([
      api.GET('/admin/settings/registry'),
      api.GET('/admin/settings', { params: { query: {} } }),
    ]);
    if (!registry.data || !listing.data) return null;
    return slaRows(registry.data.settings, listing.data.settings);
  } catch {
    return null;
  }
}

export default async function SlasPage() {
  const staff = await requireStaff();
  // The SLAs are settings now (configuration.md §10 S3): the staff who work to them read them.
  if (!can(staff, 'projects:read') && !can(staff, 'config:read')) notFound();
  const rows = await load(staff);
  return (
    <Page>
      <OpsHead
        title="SLAs"
        lede="The time limits each part of the platform works to, as the settings hold them now. Each changes in the Settings console, with no release."
        counts={rows === null ? undefined : [{ key: 'slas', value: rows.length, label: 'in use' }]}
      />
      {rows === null ? (
        <Alert tone="warning">
          <p>The settings cannot be read right now. Try again in a minute.</p>
        </Alert>
      ) : (
        <ListCard>
          <TableScroll label={`SLAs in use: ${rows.length}`}>
            <table>
              <caption>SLAs in use: {rows.length}</caption>
              <thead>
                <tr>
                  <th scope="col">SLA</th>
                  <th scope="col">Limit</th>
                  <th scope="col">What it does</th>
                  <th scope="col">Setting</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((sla) => (
                  <tr key={sla.key}>
                    <td className="font-medium">
                      {sla.group}: {sla.label}
                    </td>
                    <td className="whitespace-nowrap">
                      {sla.limit}
                      {sla.scoped > 0 ? ` (and ${sla.scoped} scoped)` : ''}
                    </td>
                    <td>{sla.help}</td>
                    <td>
                      {sla.href ? (
                        <Link href={sla.href} className={ROW_LINK}>
                          <code className={CODE}>{sla.key}</code>
                        </Link>
                      ) : (
                        <code className={CODE}>{sla.key}</code>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        </ListCard>
      )}
    </Page>
  );
}
