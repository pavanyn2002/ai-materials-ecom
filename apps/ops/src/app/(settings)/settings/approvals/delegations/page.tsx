// Delegations (adaptability.md §6.2, §6.2.1; R3-27): letting another staff member decide one's
// approval steps for a while, for one process or every one, each decision recorded as "X for Y".
// A delegation ends within 7 days of being made, since what the delegator may decide is kept as of
// then; its delegator (or an admin) ends it early. Lists those given and received, not ended.
// In the admin's look (TF-UI-40): the form in a card on the page (the e2e suite fills it in
// place), each list in a list card.
import type { Metadata } from 'next';
import { CODE, HINT, ListCard, OpsHead, Page } from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import {
  Badge,
  Card,
  EmptyState,
  Input,
  Select,
  TableScroll,
  TextArea,
} from '../../../../../components/kit';
import {
  DELEGATION_DAYS,
  delegationState,
  personText,
  type DelegationOut,
  type ProcessOut,
} from '../../../../../lib/approvals';
import { moment } from '../../../../../lib/orders';
import { can, requireStaff, type Staff } from '../../../../../lib/server';
import { PendingButton } from '../../pending-button';
import { createDelegation, revokeDelegation } from '../actions';
import { approvalProcesses, myDelegations, staffNames } from '../data';

export const metadata: Metadata = { title: 'Delegations' };

const GIVEN = 'Delegations you gave';
const RECEIVED = 'Delegations to you';

/** The form's fields: two to a row from a tablet up, one on a phone. */
// i18n-ignore: class names
const FORM_GRID = 'grid grid-cols-1 items-start gap-4 sm:grid-cols-2';

function DelegationTable({
  label,
  rows,
  staff,
  processes,
  people,
  other,
  ends,
}: {
  label: string;
  rows: DelegationOut[];
  staff: Staff;
  processes: readonly ProcessOut[];
  people: ReadonlyMap<string, string>;
  /** The column naming the other person. */
  other: 'delegateId' | 'delegatorId';
  /** Whether the viewer may end these early. */
  ends: boolean;
}) {
  const now = new Date();
  const processName = (name: string | null) =>
    name === null ? 'Every process' : (processes.find((p) => p.process === name)?.label ?? name);
  return (
    <TableScroll label={label}>
      <table>
        <caption>{label}</caption>
        <thead>
          <tr>
            <th scope="col">{other === 'delegateId' ? 'To' : 'From'}</th>
            <th scope="col">Process</th>
            <th scope="col">From – to</th>
            <th scope="col">State</th>
            {ends && <th scope="col">End early</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((d) => (
            <tr key={d.id} data-delegation={d.id}>
              <td>
                {personText(d[other], staff.userId, people)}
                {d.note && <span className={`block ${HINT}`}>{d.note}</span>}
              </td>
              <td>{processName(d.process)}</td>
              <td className="whitespace-nowrap">
                {moment(d.startsAt)} – {moment(d.endsAt)}
              </td>
              <td>
                <Badge tone={delegationState(d, now) === 'Running' ? 'success' : 'neutral'}>
                  {delegationState(d, now)}
                </Badge>
              </td>
              {ends && (
                <td>
                  <form action={revokeDelegation}>
                    <input type="hidden" name="id" value={d.id} />
                    <PendingButton size="sm" variant="secondary">
                      End now
                      <span className="sr-only">
                        {' '}
                        delegation to {personText(d.delegateId, staff.userId, people)}
                      </span>
                    </PendingButton>
                  </form>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

export default async function Delegations({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  const query = await searchParams;
  const [delegations, processes, people] = await Promise.all([
    myDelegations(staff.token),
    approvalProcesses(staff),
    staffNames(staff),
  ]);
  const given = delegations.delegations.filter((d) => d.delegatorId === staff.userId);
  const received = delegations.delegations.filter((d) => d.delegateId === staff.userId);
  const admin = can(staff, 'approvals:policies:manage');
  const common = { staff, processes, people };

  return (
    <Page>
      <OpsHead
        back={{ href: '/settings/approvals', label: 'Approvals' }}
        title="Delegations"
        lede={
          <>
            Let a colleague decide your approval steps while you are away. Each decision they make
            is recorded as theirs for you. A delegation ends within {DELEGATION_DAYS} days of being
            made; make another then. Your user id is <code className={CODE}>{staff.userId}</code>.
          </>
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error) ?? delegations.error} />
      <Card title="Delegate your approvals">
        <form action={createDelegation} className="flex flex-col items-start gap-4">
          <div className={`${FORM_GRID} w-full`}>
            <Input
              label="Delegate (staff user id)"
              name="delegateId"
              required
              maxLength={30}
              pattern="usr_[0-9A-HJKMNP-TV-Z]{26}"
              list={people.size > 0 ? 'delegation-staff' : undefined}
              hint="Their user id, usr_…: it is on their own Delegations page, and admins see it on the staff page."
            />
            {people.size > 0 && (
              <datalist id="delegation-staff">
                {[...people]
                  .filter(([id]) => id !== staff.userId)
                  .map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
              </datalist>
            )}
            {processes.length > 0 ? (
              <Select
                label="Process"
                name="process"
                defaultValue=""
                options={[
                  { value: '', label: 'Every process' },
                  ...processes.map((p) => ({ value: p.process, label: p.label })),
                ]}
              />
            ) : (
              <Input
                label="Process (optional)"
                name="process"
                maxLength={80}
                hint="One process, e.g. pricing.promotion.activate; empty for every process."
              />
            )}
            <Input
              label="Starts (India time, optional)"
              name="startsAt"
              type="datetime-local"
              hint="Empty: from now."
            />
            <Input
              label="Ends (India time)"
              name="endsAt"
              type="datetime-local"
              required
              hint={`Within ${DELEGATION_DAYS} days from now.`}
            />
            <TextArea
              label="Note (optional)"
              name="note"
              maxLength={500}
              rows={2}
              fieldClassName="sm:col-span-2"
            />
          </div>
          <PendingButton>Delegate</PendingButton>
        </form>
      </Card>
      <ListCard id="delegations-given" title={GIVEN}>
        {given.length === 0 ? (
          <EmptyState title="None running" body="Delegations you give show here until they end." />
        ) : (
          <DelegationTable label={GIVEN} rows={given} other="delegateId" ends {...common} />
        )}
      </ListCard>
      <ListCard id="delegations-received" title={RECEIVED}>
        {received.length === 0 ? (
          <EmptyState
            title="None running"
            body="When a colleague delegates to you, their steps show in your Approvals queue."
          />
        ) : (
          <DelegationTable
            label={RECEIVED}
            rows={received}
            other="delegatorId"
            ends={admin}
            {...common}
          />
        )}
      </ListCard>
    </Page>
  );
}
