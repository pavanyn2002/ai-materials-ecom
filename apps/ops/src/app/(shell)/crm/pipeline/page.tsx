// The pipeline (crm.md §3): open leads per stage from core-api, each stage opening the inbox
// filtered by it. Closed leads (won, lost, junk) are not counted; the inbox lists them by stage.
// In the admin's look (TF-UI-30): the head with its count, the stages in a list card.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ListCard, OpsHead, Page, ROW_LINK, TEXT_LINK } from '../../../../components/ds';
import { buttonLink, EmptyState, TableScroll } from '../../../../components/kit';
import { CLOSING, inboxHref, pipelineRows, STAGES } from '../../../../lib/crm';
import { can, coreApi, requireStaff } from '../../../../lib/server';

export const metadata: Metadata = { title: 'Pipeline' };

const CLOSED = ['won', ...CLOSING] as const;

export default async function PipelinePage() {
  const staff = await requireStaff();
  if (!can(staff, 'crm:read')) notFound();
  const res = await coreApi(staff.token).GET('/admin/crm/pipeline');
  if (!res.data) throw new Error(`crm pipeline: HTTP ${res.response.status}`);
  const { rows, total } = pipelineRows(res.data.stages);
  const caption = `Open leads per stage: ${total}`;
  return (
    <Page>
      <OpsHead
        // The arrow is in the link's name, as it was ("← Lead inbox").
        back={{
          href: '/crm',
          label: 'Lead inbox',
        }}
        title="Pipeline"
        lede={
          <>
            Open leads at each stage, new to quoted. A stage opens the inbox at it. Closed leads are
            in the inbox by stage:{' '}
            {CLOSED.map((status, i) => (
              <span key={status}>
                {i > 0 && ', '}
                <Link href={inboxHref({ status })} className={TEXT_LINK}>
                  {STAGES[status].label.toLowerCase()}
                </Link>
              </span>
            ))}
            .
          </>
        }
        counts={[{ key: 'open', value: total, label: 'open' }]}
      />
      <ListCard>
        {total === 0 ? (
          <EmptyState
            title="No open leads"
            body="Leads arrive from the web form, WhatsApp, SMS and ad forms, or are logged from calls, referrals and walk-ins."
            action={
              <Link href="/crm" className={buttonLink('secondary')}>
                Open the inbox
              </Link>
            }
          />
        ) : (
          <TableScroll label={caption}>
            <table>
              <caption className="sr-only">{caption}</caption>
              <thead>
                <tr>
                  <th scope="col">Stage</th>
                  <th scope="col" data-align="end">
                    Open leads
                  </th>
                  <th scope="col" data-align="end">
                    Share of open
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.status}>
                    <th scope="row">
                      <Link href={inboxHref({ status: row.status })} className={ROW_LINK}>
                        {row.label}
                      </Link>
                    </th>
                    <td data-align="end">{row.count}</td>
                    <td data-align="end">{row.share}%</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">All open</th>
                  <td data-align="end">{total}</td>
                  <td data-align="end">100%</td>
                </tr>
              </tfoot>
            </table>
          </TableScroll>
        )}
      </ListCard>
    </Page>
  );
}
