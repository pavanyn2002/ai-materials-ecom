// The roles and what each allows (identity.md §3, FS-03), read from Identity: staff roles, which
// admins give on Staff and roles, and the roles a business gives its own people. Roles are product
// structure in code (pro-team.md T1), so this page reads them and changes nothing. Needs
// roles:read.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CODE, ListCard, OpsHead, Page, TEXT_LINK } from '../../../../components/ds';
import { Badge, TableScroll } from '../../../../components/kit';
import { permissionGroups, sortRoles } from '../../../../lib/people';
import { statusWords } from '../../../../lib/search';
import { can, identity, requireStaff } from '../../../../lib/server';

export const metadata: Metadata = { title: 'Roles' };

type Role = { key: string; permissions: string[] };

function RoleTable({ caption, roles }: { caption: string; roles: Role[] }) {
  return (
    <TableScroll label={caption}>
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Role</th>
            <th scope="col">What it allows</th>
          </tr>
        </thead>
        <tbody>
          {sortRoles(roles).map((role) => (
            <tr key={role.key}>
              <th scope="row" className="align-top">
                <span className="flex flex-col items-start gap-1">
                  <strong className="font-semibold">{statusWords(role.key)}</strong>
                  <span className="text-sm font-normal text-ink-muted">
                    {role.permissions.length}{' '}
                    {role.permissions.length === 1 ? 'permission' : 'permissions'}
                  </span>
                </span>
              </th>
              <td>
                <dl className="flex flex-col gap-1.5">
                  {permissionGroups(role.permissions).map((group) => (
                    <div key={group.area} className="flex flex-wrap items-baseline gap-1.5">
                      <dt className="text-sm font-semibold">{statusWords(group.area)}:</dt>
                      {group.permissions.map((permission) => (
                        <dd key={permission}>
                          <code className={CODE}>{permission}</code>
                        </dd>
                      ))}
                    </div>
                  ))}
                </dl>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

export default async function RolesPage() {
  const staff = await requireStaff();
  if (!can(staff, 'roles:read')) notFound();
  const res = await identity(staff.token).GET('/admin/roles');
  if (!res.data) throw new Error(`roles: HTTP ${res.response.status}`);
  const { staffRoles, orgRoles } = res.data;
  return (
    <Page>
      <OpsHead
        title="Roles"
        eyebrow={<Badge tone="info">{staffRoles.length + orgRoles.length} roles</Badge>}
        lede={
          <>
            What each role allows, as Identity grants it. Staff roles are given on{' '}
            {can(staff, 'staff:manage') ? (
              <Link href="/admin/staff" className={TEXT_LINK}>
                Staff and roles
              </Link>
            ) : (
              'Staff and roles'
            )}
            ; a business gives its own people a business role in its app. Roles are part of the
            product, so they are read here, not edited.
          </>
        }
      />
      <ListCard id="staff-roles" title="Staff roles">
        <RoleTable caption="Staff roles" roles={staffRoles} />
      </ListCard>
      <ListCard id="org-roles" title="Business roles">
        <RoleTable caption="Business roles" roles={orgRoles} />
      </ListCard>
    </Page>
  );
}
