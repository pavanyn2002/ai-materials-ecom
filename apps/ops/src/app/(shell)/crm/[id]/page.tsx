// One lead (crm.md §2, §3, §11): its stage and first-response deadline, its facts, what presales
// learnt, its projects (§12) and its timeline; with the steps that work it for staff who may
// (crm:manage), and starting a project from it for those who also manage projects. An AI summary
// slot sits near the top. In the admin's look (TF-UI-30): a main column and a side column of
// facts and steps on a wide screen.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CustomFieldsSection } from '../../../../components/custom-fields';
import {
  CODE,
  Muted,
  OpsHead,
  Page,
  RECORD_COLUMN,
  RECORD_LAYOUT,
  RecordStep,
} from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Card } from '../../../../components/kit';
import {
  agentNames,
  canBook,
  firstContactAt,
  isOpenStage,
  LEAD_ID,
  leadTitle,
  SOURCES,
} from '../../../../lib/crm';
import { moment } from '../../../../lib/orders';
import { can, coreApi, edition, requireStaff } from '../../../../lib/server';
import { peopleNames } from '../../../../lib/staff-names';
import { ResponseBadge, StageBadge } from '../badges';
import {
  ActivityForm,
  AssignForm,
  BookingForm,
  CloseForm,
  FollowUpForm,
  MoveForm,
  QualificationForm,
  ReopenForm,
} from './forms';
import { LeadAiPanel } from './lead-ai-panel';
import { LeadProjectsCard } from './project-card';
import { Facts, QualificationFacts, Timeline } from './sections';

export const metadata: Metadata = { title: 'Lead' };

/** Parts of a card one under the other, a hairline between them. */
// i18n-ignore: class names
const STACK = 'flex flex-col gap-5 [&>*+*]:border-border [&>*+*]:border-t [&>*+*]:pt-5';

export default async function LeadPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'crm:read')) notFound();
  const { id } = await params;
  if (!LEAD_ID.test(id)) notFound();
  const query = await searchParams;
  const api = coreApi(staff.token);
  // Projects are not in every edition: where they are off, the lead has none to read.
  const readsProjects = can(staff, 'projects:read') && (await edition()).parts.projects;
  const [res, agentList, projectList] = await Promise.all([
    api.GET('/admin/crm/leads/{id}', { params: { path: { id } } }),
    api.GET('/admin/crm/agents'),
    // The lead's projects (projects.md §12); the card says when they did not load.
    readsProjects
      ? api.GET('/admin/projects', { params: { query: { leadId: id } } }).catch(() => null)
      : Promise.resolve(null),
  ]);
  if (res.response.status === 404) notFound();
  if (!res.data) throw new Error(`crm lead: HTTP ${res.response.status}`);
  const { lead, activities } = res.data;
  const agents = agentList.data?.agents ?? [];
  // Agents by name, and anyone else in the timeline (an admin, a second agent) by name too; the
  // lead's customer account as well (FI-15).
  const others = await peopleNames(staff, [
    lead.assignedTo,
    lead.userId,
    ...activities.map((a) => a.actor),
  ]);
  const names = new Map([...others, ...agentNames(agents)]);
  const canManage = can(staff, 'crm:manage');
  const open = isOpenStage(lead.status);
  const now = new Date();
  const firstContact = firstContactAt(activities);
  return (
    <Page>
      <OpsHead
        // The arrow is in the link's name, as it was ("← Lead inbox").
        back={{
          href: '/crm',
          label: 'Lead inbox',
        }}
        title={leadTitle(lead)}
        eyebrow={
          <span className="flex flex-wrap items-center gap-2">
            <StageBadge status={lead.status} />
            <ResponseBadge lead={lead} now={now} />
          </span>
        }
        meta={
          <>
            {SOURCES[lead.source]} · <code className={CODE}>{lead.id}</code>
            {firstContact ? ` · first contact ${moment(firstContact)}` : ''}
          </>
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <LeadAiPanel leadId={lead.id} />
      <div className={RECORD_LAYOUT}>
        <div className={RECORD_COLUMN}>
          {canManage && (
            <Card
              title="Log a call or note"
              description="A call with the customer counts as the first response and clears the follow-up. WhatsApp and SMS replies go from the Comms inbox."
            >
              <div id="activity" className="scroll-mt-6">
                <ActivityForm lead={lead} />
              </div>
            </Card>
          )}
          <Card title="Qualification">
            <div className={STACK}>
              <QualificationFacts lead={lead} />
              {canManage && open && (
                <RecordStep
                  id="qualification"
                  title={lead.qualification ? 'Change it' : 'Qualify'}
                  hint="Projects start from the brief. It is personal data: only staff who work leads see it."
                >
                  <QualificationForm lead={lead} />
                </RecordStep>
              )}
            </div>
          </Card>
          {readsProjects && (
            <LeadProjectsCard
              lead={lead}
              customerName={lead.userId ? names.get(lead.userId) : undefined}
              projects={projectList?.data?.projects ?? null}
              canStart={canManage && can(staff, 'projects:manage')}
            />
          )}
          <CustomFieldsSection
            staff={staff}
            recordType="crm_leads"
            recordId={lead.id}
            returnTo={`/crm/${lead.id}`}
          />
          <Card title="Timeline">
            <Timeline activities={activities} agents={names} />
          </Card>
        </div>
        <aside data-ds aria-label="Lead details and steps" className={RECORD_COLUMN}>
          <Facts lead={lead} agents={names} full={canManage} now={now} />
          {canManage ? (
            <Card title="Steps">
              <div className={STACK}>
                <MoveForm lead={lead} />
                <CloseForm lead={lead} />
                <ReopenForm lead={lead} />
                <AssignForm lead={lead} agents={agents} />
                <FollowUpForm lead={lead} now={now} />
                {canBook(lead) ? (
                  <BookingForm lead={lead} now={now} />
                ) : (
                  open && (
                    <Muted>
                      A consultation or site visit is booked once the lead is qualified.
                    </Muted>
                  )
                )}
              </div>
            </Card>
          ) : (
            <Muted>Your role can read this lead but not work it.</Muted>
          )}
        </aside>
      </div>
    </Page>
  );
}
