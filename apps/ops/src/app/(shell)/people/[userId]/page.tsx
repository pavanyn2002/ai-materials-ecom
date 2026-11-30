// A person's account for Ops (identity.md §5, FS-03): their status, contacts (masked), the
// businesses they belong to and how many devices they are signed in on, with suspend, reactivate
// and sign out everywhere for staff who hold those permissions. Each action opens a dialog that
// says what it does before it is done (TF-UI-31). Reading needs users:read, as search's People
// section does.
import { isId } from '@platform/kernel';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  CODE,
  Facts,
  Muted,
  OpsHead,
  Page,
  RECORD_COLUMN,
  RECORD_LAYOUT,
  TEXT_LINK,
} from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Badge, Button, Card, EmptyState, TableScroll } from '../../../../components/kit';
import { DialogActions, DialogLink, RouteDialog } from '../../../../components/route-dialog';
import { dialogHref, openDialog } from '../../../../lib/dialog';
import { moment } from '../../../../lib/orders';
import { personTitle, USER_ACTIONS, userActions, userStatus } from '../../../../lib/people';
import { statusWords } from '../../../../lib/search';
import { can, identity, requireStaff } from '../../../../lib/server';
import { actOnUser } from './actions';

export const metadata: Metadata = { title: 'Person' };

export default async function PersonPage({
  params,
  searchParams,
}: {
  params: Promise<{ userId: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'users:read')) notFound();
  const { userId } = await params;
  if (!isId('usr', userId)) notFound();
  const query = await searchParams;
  const path = `/people/${userId}`;
  const res = await identity(staff.token).GET('/admin/users/{userId}', {
    params: { path: { userId } },
  });
  if (res.response.status === 404) {
    return (
      <Page>
        <OpsHead back={{ href: '/search', label: 'Search' }} title="No such person" />
        <Card>
          <EmptyState title="No such person" body={`Identity has no user ${userId}.`} />
        </Card>
      </Page>
    );
  }
  if (!res.data) throw new Error(`user: HTTP ${res.response.status}`);
  const user = res.data;
  const status = userStatus(user.status);
  const actions = userActions(user, staff.permissions);
  const open = openDialog(query);
  const opened = actions.find((action) => action === open);
  const closeHref = dialogHref(path, query);
  const facts = [
    { key: 'status', label: 'Status', value: status.label },
    { key: 'joined', label: 'Joined', value: moment(user.createdAt) },
    {
      key: 'active',
      label: 'Last active',
      value: user.lastActiveAt ? moment(user.lastActiveAt) : 'Not yet',
    },
    {
      key: 'sessions',
      label: 'Signed in on',
      value: `${user.activeSessions} ${user.activeSessions === 1 ? 'device' : 'devices'}`,
    },
  ];
  return (
    <Page>
      <OpsHead
        back={{ href: `/search?q=${encodeURIComponent(userId)}`, label: 'Search' }}
        title={personTitle(user)}
        eyebrow={<Badge tone={status.tone}>{status.label}</Badge>}
        meta={<code className={CODE}>{user.id}</code>}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <div className={RECORD_LAYOUT}>
        <div className={RECORD_COLUMN}>
          <Card title="Account">
            <Facts items={facts} />
          </Card>
          <Card title="Contacts" description="Masked: Ops never sees a full number." flush>
            {user.identities.length === 0 ? (
              <Muted className="px-5 py-4">No contacts.</Muted>
            ) : (
              <TableScroll label="Contacts">
                <table>
                  <caption>Contacts</caption>
                  <thead>
                    <tr>
                      <th scope="col">Kind</th>
                      <th scope="col">Contact</th>
                      <th scope="col">Verified</th>
                    </tr>
                  </thead>
                  <tbody>
                    {user.identities.map((contact) => (
                      <tr key={`${contact.kind}-${contact.masked}`}>
                        <td>{contact.kind === 'phone' ? 'Phone' : 'Email'}</td>
                        <td>{contact.masked}</td>
                        <td>{contact.verified ? 'Yes' : <Badge tone="warning">Not yet</Badge>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableScroll>
            )}
          </Card>
          <Card title="Businesses" flush>
            {user.memberships.length === 0 ? (
              <Muted className="px-5 py-4">Not a member of any business.</Muted>
            ) : (
              <TableScroll label="Businesses">
                <table>
                  <caption>Businesses</caption>
                  <thead>
                    <tr>
                      <th scope="col">Business</th>
                      <th scope="col">Role</th>
                      <th scope="col">Membership</th>
                    </tr>
                  </thead>
                  <tbody>
                    {user.memberships.map((m) => (
                      <tr key={m.orgId}>
                        <td>
                          <span className="flex flex-col items-start gap-1">
                            <strong className="font-semibold">{m.orgName}</strong>
                            <code className={CODE}>{m.orgId}</code>
                          </span>
                        </td>
                        <td>{statusWords(m.role)}</td>
                        <td>{statusWords(m.status)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableScroll>
            )}
          </Card>
        </div>
        <div className={RECORD_COLUMN}>
          <Card title="Actions">
            {actions.length === 0 ? (
              <Muted>Your role can see this person but has nothing to do here.</Muted>
            ) : (
              <div className="flex flex-wrap gap-2">
                {actions.map((action) => (
                  <DialogLink
                    key={action}
                    href={dialogHref(path, query, action)}
                    dialog={action}
                    tone={action === 'reactivate' ? 'brand' : 'danger'}
                    size="sm"
                  >
                    {USER_ACTIONS[action].button}
                  </DialogLink>
                ))}
              </div>
            )}
            <Link
              href={`/search?q=${encodeURIComponent(userId)}`}
              className={`${TEXT_LINK} mt-3 inline-block text-sm`}
            >
              Their projects, jobs and orders
            </Link>
          </Card>
        </div>
      </div>
      {opened && (
        <RouteDialog
          dialog={opened}
          title={USER_ACTIONS[opened].title}
          description={USER_ACTIONS[opened].description}
          closeHref={closeHref}
        >
          <form action={actOnUser}>
            <input type="hidden" name="userId" value={user.id} />
            <input type="hidden" name="action" value={opened} />
            <DialogActions closeHref={closeHref}>
              <Button type="submit" variant={opened === 'reactivate' ? 'primary' : 'danger'}>
                {USER_ACTIONS[opened].button}
              </Button>
            </DialogActions>
          </form>
        </RouteDialog>
      )}
    </Page>
  );
}
