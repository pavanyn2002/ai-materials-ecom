// The lead inbox (crm.md §3, §5; R1 gap): every lead from every channel with its first-response
// deadline, in core-api's order, by view (all open, mine, overdue, follow-up due) and stage.
// Staff who may work leads log calls, referrals and walk-ins here. In the admin's look
// (TF-UI-30): the head with its counts and actions, the view tabs, the leads in a list card with
// the stage filter over them and the pager under them, then the log form's card.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ListCard, OpsHead, Page, Pager, type HeadCount } from '../../../components/ds';
import { Flash, one, type SearchParams } from '../../../components/flash';
import { Button, buttonLink, Card, EmptyState, Select } from '../../../components/kit';
import { TabLinks } from '../../../components/tab-links';
import {
  agentNames,
  ALL_STAGES,
  countLabel,
  emptyInbox,
  INBOX_PAGE,
  INBOX_VIEWS,
  inboxHref,
  inboxQuery,
  parseInbox,
  pipelineRows,
  STAGES,
} from '../../../lib/crm';
import { can, coreApi, requireStaff } from '../../../lib/server';
import { peopleNames } from '../../../lib/staff-names';
import { InboxTable } from './inbox-table';
import { LogLeadForm } from './log-form';

export const metadata: Metadata = { title: 'Lead inbox' };

const STAGE_OPTIONS = ALL_STAGES.map((s) => ({ value: s, label: STAGES[s].label }));

export default async function LeadInboxPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'crm:read')) notFound();
  const query = await searchParams;
  const filter = parseInbox({
    view: one(query.view),
    status: one(query.status),
    cursor: one(query.cursor),
  });
  const api = coreApi(staff.token);
  // The head counts and agent names are extras: the inbox stands without them.
  const [list, agents, pipeline, overdue, followUps] = await Promise.all([
    api.GET('/admin/crm/leads', { params: { query: inboxQuery(filter, staff.userId) } }),
    api.GET('/admin/crm/agents'),
    api.GET('/admin/crm/pipeline'),
    api.GET('/admin/crm/leads', { params: { query: { overdue: 'true' } } }),
    api.GET('/admin/crm/leads', { params: { query: { followUpDue: 'true' } } }),
  ]);
  if (!list.data) throw new Error(`crm leads: HTTP ${list.response.status}`);
  const leads = list.data.leads;
  const next = list.data.nextCursor;
  // Agents by name; a lead held by someone who is no longer an agent is named too where the
  // viewer may read names (FI-15). The names read never rejects, and the id shows instead.
  const agentsByName = agentNames(agents.data?.agents ?? []);
  const others = await peopleNames(
    staff,
    leads.map((l) => l.assignedTo).filter((id) => id !== null && !agentsByName.has(id)),
  );
  const names = new Map([...others, ...agentsByName]);
  const canManage = can(staff, 'crm:manage');
  const view = INBOX_VIEWS.find((v) => v.key === filter.view)!;
  const caption = `${view.label}${filter.status ? ` at ${STAGES[filter.status].label}` : ''}: ${countLabel(leads.length, next !== null)} leads${filter.cursor ? ' (an older page)' : ''}`;
  const empty = emptyInbox(filter);
  const counts: HeadCount[] = [
    ...(pipeline.data
      ? [{ key: 'open', value: pipelineRows(pipeline.data.stages).total, label: 'open' }]
      : []),
    ...(overdue.data
      ? [
          {
            key: 'overdue',
            value: countLabel(overdue.data.leads.length, overdue.data.nextCursor !== null),
            label: 'overdue',
          },
        ]
      : []),
    ...(followUps.data
      ? [
          {
            key: 'follow-ups',
            value: countLabel(followUps.data.leads.length, followUps.data.nextCursor !== null),
            label: 'follow-ups due',
          },
        ]
      : []),
  ];
  const pages = [
    ...(filter.cursor
      ? [
          {
            key: 'first',
            href: inboxHref({ ...filter, cursor: undefined }),
            label: 'Most urgent first',
          },
        ]
      : []),
    ...(next !== null
      ? [
          {
            key: 'older',
            href: inboxHref({ ...filter, cursor: next }),
            label: `Older: the next ${INBOX_PAGE}`,
          },
        ]
      : []),
  ];
  return (
    <Page>
      <OpsHead
        title="Lead inbox"
        lede="Every enquiry from the web form, WhatsApp, SMS, ad forms, calls, referrals and walk-ins, one lead per number. Unanswered leads come first, soonest deadline first: the first response is due within 15 minutes of business hours (09:00 to 21:00 IST)."
        counts={counts}
        actions={
          <>
            <Link href="/crm/pipeline" className={buttonLink('secondary')}>
              Pipeline
            </Link>
            {canManage && (
              <Link href="#log" className={buttonLink('primary')}>
                Log a contact
              </Link>
            )}
          </>
        }
      />
      {/* The log form's refusals show beside it, where its redirect lands (#log). */}
      <Flash notice={one(query.notice)} error={canManage ? undefined : one(query.error)} />
      <TabLinks
        label="Inbox views"
        current={filter.view}
        tabs={INBOX_VIEWS.map((v) => ({
          key: v.key,
          label: v.label,
          href: inboxHref({ view: v.key, status: filter.status }),
        }))}
      />
      <ListCard
        toolbar={
          <form
            method="get"
            action="/crm"
            aria-label="Filter by stage"
            className="flex w-full flex-wrap items-end gap-3"
          >
            {filter.view !== 'open' && <input type="hidden" name="view" value={filter.view} />}
            <Select
              label="Stage"
              name="status"
              defaultValue={filter.status ?? ''}
              placeholder="Every open stage"
              options={STAGE_OPTIONS}
              fieldClassName="w-full sm:w-56"
            />
            <Button type="submit" variant="secondary">
              Show
            </Button>
            {filter.status && (
              <Link href={inboxHref({ view: filter.view })} className={buttonLink('ghost')}>
                Every open stage
              </Link>
            )}
          </form>
        }
        footer={pages.length > 0 ? <Pager label="Inbox pages" links={pages} /> : undefined}
      >
        {leads.length === 0 ? (
          <EmptyState
            title={empty.title}
            body={empty.body}
            action={
              filter.view !== 'open' || filter.status ? (
                <Link href="/crm" className={buttonLink('secondary')}>
                  All open leads
                </Link>
              ) : canManage ? (
                <Link href="#log" className={buttonLink('secondary')}>
                  Log a call, referral or walk-in
                </Link>
              ) : undefined
            }
          />
        ) : (
          <InboxTable leads={leads} agents={names} now={new Date()} caption={caption} />
        )}
      </ListCard>
      {canManage && (
        <Card
          id="log"
          title="Log a call, referral or walk-in"
          description="The lead goes to an active agent for its city, with a first-response deadline. A call counts as answered."
          className="scroll-mt-6"
        >
          <Flash error={one(query.error)} />
          <LogLeadForm />
        </Card>
      )}
    </Page>
  );
}
