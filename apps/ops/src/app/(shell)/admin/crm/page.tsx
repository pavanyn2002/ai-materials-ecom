// Presales agents and snippets (crm.md §5, §11): who answers new leads, by city, and the call
// scripts and quick replies agents use. Everyone with crm:read sees them; CRM admins change them.
// In the admin's look (TF-UI-40): each list in a card, its add-or-edit form in a card beside
// it from a wide screen (the e2e suite drives the forms in place, so they stay on the page).
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { OpsHead, Page, RECORD_LAYOUT, type HeadCount } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Card, EmptyState, ErrorState } from '../../../../components/kit';
import { errorCode } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { AgentForm, AgentsTable, SnippetForm, SnippetsTable } from './sections';

export const metadata: Metadata = { title: 'Presales agents and snippets' };

/** A list alone, when there is no form beside it. */
// i18n-ignore: class names
const ONE_COLUMN = 'grid min-w-0 grid-cols-1 gap-6';

export default async function CrmAdminPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'crm:read')) notFound();
  const query = await searchParams;
  const api = coreApi(staff.token);
  const [agents, snippets] = await Promise.all([
    api.GET('/admin/crm/agents'),
    api.GET('/admin/crm/snippets'),
  ]);
  const loadError = agents.error ?? snippets.error;
  const agentList = agents.data?.agents ?? [];
  const snippetList = snippets.data?.snippets ?? [];
  const canAdmin = can(staff, 'crm:admin');
  const editingAgent = agentList.find((a) => a.userId === one(query.agent));
  const editingSnippet = snippetList.find((s) => s.id === one(query.snippet));
  const layout = canAdmin ? RECORD_LAYOUT : ONE_COLUMN;
  const counts: HeadCount[] = [
    ...(agents.data
      ? [
          {
            key: 'agents',
            value: agentList.filter((a) => a.active).length,
            label: 'active agents',
          },
        ]
      : []),
    ...(snippets.data
      ? [
          {
            key: 'snippets',
            value: snippetList.filter((s) => s.active).length,
            label: 'snippets in use',
          },
        ]
      : []),
  ];
  return (
    <Page>
      <OpsHead
        title="Presales agents and snippets"
        lede="A new lead goes to an active agent covering its city, the one with the fewest open leads; an agent with no cities covers every city. Quick replies are pasted into the Comms inbox within WhatsApp’s 24-hour window; they are not message templates."
        counts={counts}
      />
      <Flash
        notice={one(query.notice)}
        error={one(query.error) ?? (loadError ? errorCode(loadError) : undefined)}
      />
      <div id="agents" className={`scroll-mt-6 ${layout}`}>
        <Card flush title="Agents" description="Presales staff who answer new leads.">
          {!agents.data ? (
            <ErrorState
              title="Agents did not load"
              body="Nothing was changed. Refresh to try again."
            />
          ) : agentList.length === 0 ? (
            <EmptyState
              title="No presales agents"
              body={
                canAdmin
                  ? 'New leads wait unassigned, with their deadlines running, until an agent is added.'
                  : 'New leads wait unassigned until a CRM admin adds an agent.'
              }
            />
          ) : (
            <AgentsTable agents={agentList} canAdmin={canAdmin} />
          )}
        </Card>
        {canAdmin && (
          <Card
            id="agent-form"
            className="scroll-mt-6"
            title={editingAgent ? `Edit ${editingAgent.name}` : 'Add an agent'}
          >
            <AgentForm key={editingAgent?.userId ?? 'new'} agent={editingAgent} />
          </Card>
        )}
      </div>
      <div id="snippets" className={`scroll-mt-6 ${layout}`}>
        <Card
          flush
          title="Call scripts and quick replies"
          description="What agents say on a call, and what they paste into a conversation."
        >
          {!snippets.data ? (
            <ErrorState
              title="Scripts and quick replies did not load"
              body="Nothing was changed. Refresh to try again."
            />
          ) : snippetList.length === 0 ? (
            <EmptyState
              title="No scripts or quick replies"
              body={
                canAdmin
                  ? 'Add the opening call script first: what to ask to qualify a lead.'
                  : 'A CRM admin adds them.'
              }
            />
          ) : (
            <SnippetsTable snippets={snippetList} canAdmin={canAdmin} />
          )}
        </Card>
        {canAdmin && (
          <Card
            id="snippet-form"
            className="scroll-mt-6"
            title={editingSnippet ? `Edit “${editingSnippet.title}”` : 'Add a script or reply'}
          >
            <SnippetForm key={editingSnippet?.id ?? 'new'} snippet={editingSnippet} />
          </Card>
        )}
      </div>
    </Page>
  );
}
