import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { OpsHead, Page } from '../../../components/ds';
import { Flash, one, type SearchParams } from '../../../components/flash';
import { buttonLink } from '../../../components/kit';
import { byDeadline, ticketRow } from '../../../lib/support';
import { can, coreApi, requireStaff } from '../../../lib/server';
import { SupportQueue } from './queue';

export const metadata: Metadata = { title: 'Support desk' };

export default async function SupportDeskPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'support:read')) notFound();
  const query = await searchParams;
  const api = coreApi(staff.token);
  // core-api's default read is the open and waiting tickets; resolved ones are a second read.
  const lists = await Promise.all(
    [undefined, 'resolved' as const].map(async (status) => {
      const res = await api.GET('/admin/support/tickets', {
        params: { query: status ? { status } : {} },
      });
      if (!res.data) throw new Error(`support tickets: HTTP ${res.response.status}`);
      return res.data.tickets;
    }),
  );
  const now = new Date();
  const rows = lists
    .flat()
    .map((ticket) => ticketRow(ticket, now, staff.userId))
    .sort(byDeadline);
  const breached = rows.filter((r) => r.breached && r.status !== 'resolved').length;
  const grievances = rows.filter((r) => r.kind === 'grievance' && r.status !== 'resolved').length;
  return (
    <Page>
      <OpsHead
        title="Support desk"
        lede="Tickets from every channel, soonest deadline first: the first reply is due until one is sent, then the resolution. A missed deadline escalates the ticket."
        counts={[
          { key: 'breached', value: breached, label: 'breached' },
          { key: 'grievances', value: grievances, label: 'grievances open' },
        ]}
        actions={
          can(staff, 'support:manage') ? (
            <Link href="/support/new" className={buttonLink('primary')}>
              Log a ticket
            </Link>
          ) : null
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <SupportQueue rows={rows} />
    </Page>
  );
}
