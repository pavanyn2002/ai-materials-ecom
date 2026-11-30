// The presales admin page's sections (crm.md §5, §11): agents and the cities they cover, call
// scripts and quick replies; each list with its row steps, and the form that adds or edits one
// (filled from `?agent=` or `?snippet=`). Server components.
// In the admin's look (TF-UI-40): the lists as the admin's tables, the forms on the kit.
import Link from 'next/link';
import type { ReactNode } from 'react';
import { CHECK, CHECK_BOX, CODE, FIELDSET, HINT, LEGEND, opsCta } from '../../../../components/ds';
import { Badge, Button, Input, Select, TableScroll, TextArea } from '../../../../components/kit';
import {
  optionsOf,
  serviceLabel,
  SNIPPET_KINDS,
  type Agent,
  type Snippet,
} from '../../../../lib/crm';
import { saveAgent, saveSnippet, toggleAgent, toggleSnippet } from './actions';

/** A form on the page: its fields full width, one under the other, its buttons last. */
// i18n-ignore: class names
const FORM = 'flex min-w-0 flex-col gap-4';

/** A row's or a form's buttons, side by side. */
// i18n-ignore: class names
const ACTIONS = 'flex flex-wrap items-center gap-2';

const InUse = ({ active, on, off }: { active: boolean; on: string; off: string }) => (
  <Badge tone={active ? 'success' : 'neutral'}>
    <span aria-hidden="true">{active ? '●' : '○'}</span>
    {active ? on : off}
  </Badge>
);

/** A row step's name says which row it is for, for screen readers. */
const Named = ({ verb, name }: { verb: string; name: string }) => (
  <>
    {verb}
    <span className="sr-only"> {name}</span>
  </>
);

function Table({
  caption,
  headers,
  children,
}: {
  caption: string;
  headers: string[];
  children: ReactNode;
}) {
  return (
    <TableScroll label={caption}>
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </TableScroll>
  );
}

export function AgentsTable({ agents, canAdmin }: { agents: Agent[]; canAdmin: boolean }) {
  return (
    <Table
      caption={`Presales agents: ${agents.length}`}
      headers={['Name', 'Cities', 'Status', ...(canAdmin ? ['Steps'] : [])]}
    >
      {agents.map((agent) => (
        <tr key={agent.userId}>
          <td>
            <span className="font-semibold">{agent.name}</span>
            <span className={`block ${HINT}`}>
              <code className={CODE}>{agent.userId}</code>
            </span>
          </td>
          <td>{agent.cities.length > 0 ? agent.cities.join(', ') : 'Every city'}</td>
          <td>
            <InUse active={agent.active} on="Gets new leads" off="Paused" />
          </td>
          {canAdmin && (
            <td>
              <div className={ACTIONS}>
                <Link
                  href={`/admin/crm?agent=${agent.userId}#agent-form`}
                  className={opsCta('ghost', 'sm')}
                >
                  <Named verb="Edit" name={agent.name} />
                </Link>
                <form action={toggleAgent}>
                  <input type="hidden" name="userId" value={agent.userId} />
                  <Button type="submit" variant="secondary" size="sm">
                    <Named verb={agent.active ? 'Pause' : 'Resume'} name={agent.name} />
                  </Button>
                </form>
              </div>
            </td>
          )}
        </tr>
      ))}
    </Table>
  );
}

export function AgentForm({ agent }: { agent: Agent | undefined }) {
  return (
    <form action={saveAgent} className={FORM}>
      <Input
        label="Staff user id (usr_…)"
        name="userId"
        required
        maxLength={40}
        defaultValue={agent?.userId}
        readOnly={Boolean(agent)}
        hint={agent ? 'The staff member this agent is.' : 'Find it under Staff and roles.'}
      />
      <Input
        label="Name the inbox shows"
        name="name"
        required
        minLength={2}
        maxLength={120}
        defaultValue={agent?.name}
      />
      <Input
        label="Cities"
        name="cities"
        maxLength={1700}
        defaultValue={agent?.cities.join(', ')}
        hint="Separated by commas, at most 20. Empty: every city."
      />
      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>New leads</legend>
        <label className={CHECK}>
          <input
            type="checkbox"
            name="active"
            defaultChecked={agent?.active ?? true}
            className={CHECK_BOX}
          />
          <span>Active: gets new leads</span>
        </label>
      </fieldset>
      <div className={ACTIONS}>
        <Button type="submit">{agent ? 'Save agent' : 'Add agent'}</Button>
        {agent && (
          <Link href="/admin/crm#agents" className={opsCta('ghost')}>
            Cancel
          </Link>
        )}
      </div>
    </form>
  );
}

/** The first words of a script, to tell them apart in the list. */
const preview = (body: string) => (body.length > 140 ? `${body.slice(0, 140)}…` : body);

export function SnippetsTable({ snippets, canAdmin }: { snippets: Snippet[]; canAdmin: boolean }) {
  return (
    <Table
      caption={`Call scripts and quick replies: ${snippets.length}`}
      headers={['Kind', 'Title', 'Service', 'Status', ...(canAdmin ? ['Steps'] : [])]}
    >
      {snippets.map((snippet) => (
        <tr key={snippet.id}>
          <td>{SNIPPET_KINDS[snippet.kind]}</td>
          <td>
            <span className="font-semibold">{snippet.title}</span>
            <span className={`block max-w-md ${HINT}`}>{preview(snippet.body)}</span>
          </td>
          <td>{serviceLabel(snippet.serviceCode) ?? 'Every service'}</td>
          <td>
            <InUse active={snippet.active} on="In use" off="Out of use" />
          </td>
          {canAdmin && (
            <td>
              <div className={ACTIONS}>
                <Link
                  href={`/admin/crm?snippet=${snippet.id}#snippet-form`}
                  className={opsCta('ghost', 'sm')}
                >
                  <Named verb="Edit" name={snippet.title} />
                </Link>
                <form action={toggleSnippet}>
                  <input type="hidden" name="snippetId" value={snippet.id} />
                  <Button type="submit" variant="secondary" size="sm">
                    <Named
                      verb={snippet.active ? 'Take out of use' : 'Use again'}
                      name={snippet.title}
                    />
                  </Button>
                </form>
              </div>
            </td>
          )}
        </tr>
      ))}
    </Table>
  );
}

export function SnippetForm({ snippet }: { snippet: Snippet | undefined }) {
  return (
    <form action={saveSnippet} className={FORM}>
      {snippet && <input type="hidden" name="snippetId" value={snippet.id} />}
      <Select
        label="Kind"
        name="kind"
        defaultValue={snippet?.kind ?? 'script'}
        options={optionsOf(SNIPPET_KINDS)}
      />
      <Input
        label="Title"
        name="title"
        required
        minLength={2}
        maxLength={120}
        defaultValue={snippet?.title}
      />
      <TextArea
        label="Text"
        name="body"
        required
        minLength={2}
        maxLength={2000}
        rows={6}
        defaultValue={snippet?.body}
      />
      <Input
        label="Service code (optional)"
        name="serviceCode"
        maxLength={40}
        placeholder="tiling"
        defaultValue={snippet?.serviceCode ?? undefined}
        hint="Empty: for every service."
      />
      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>Use</legend>
        <label className={CHECK}>
          <input
            type="checkbox"
            name="active"
            defaultChecked={snippet?.active ?? true}
            className={CHECK_BOX}
          />
          <span>In use: agents see it</span>
        </label>
      </fieldset>
      <div className={ACTIONS}>
        <Button type="submit">{snippet ? 'Save' : 'Add'}</Button>
        {snippet && (
          <Link href="/admin/crm#snippets" className={opsCta('ghost')}>
            Cancel
          </Link>
        )}
      </div>
    </form>
  );
}
