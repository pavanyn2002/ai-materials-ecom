'use client';
// The staff list (TF-UI-30: the kit's table): each person's name and id, status, first sign-in,
// and their roles and cities, editable in the row for those who may assign them, and the link
// that opens the dialog to disable them (FS-03).
import { CODE } from '../../../../components/ds';
import { Badge, EmptyState, Table, type Column } from '../../../../components/kit';
import { DialogLink } from '../../../../components/route-dialog';
import { CityEditor, type CityOption } from './city-editor';
import { RoleEditor } from './role-editor';

interface Person {
  userId: string;
  displayName: string | null;
  status: string;
  roles: string[];
  signedInBefore: boolean;
  /** Registry slugs; empty with `allCities` (cities.md C7). */
  cities: string[];
  allCities: boolean;
  /** Who asked to widen them to every city; a second admin approves. */
  widening: string | null;
  /** The link that opens the disable dialog; null when they cannot be disabled from here. */
  disableHref: string | null;
}

export function StaffTable({
  people,
  canAssign,
  cityOptions,
}: {
  people: Person[];
  canAssign: boolean;
  cityOptions: CityOption[];
}) {
  const cityName = (slug: string) => cityOptions.find((c) => c.slug === slug)?.name ?? slug;
  const columns: Column<Person>[] = [
    {
      key: 'name',
      header: 'Name',
      render: (p) => (
        <span className="flex flex-col items-start gap-1">
          <strong className="font-semibold">{p.displayName ?? 'Unnamed'}</strong>
          <code className={CODE}>{p.userId}</code>
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (p) => (
        <Badge tone={p.status === 'active' ? 'success' : 'danger'}>
          {p.status === 'active' ? 'Active' : 'Disabled'}
        </Badge>
      ),
      width: '7rem',
    },
    {
      key: 'signin',
      header: 'Signed in',
      render: (p) => (p.signedInBefore ? 'Yes' : <Badge tone="warning">Not yet</Badge>),
      width: '7rem',
    },
    {
      key: 'roles',
      header: 'Roles',
      render: (p) =>
        canAssign ? (
          <RoleEditor userId={p.userId} name={p.displayName ?? p.userId} roles={p.roles} />
        ) : (
          p.roles.join(', ') || 'None'
        ),
    },
    {
      key: 'cities',
      header: 'Cities',
      render: (p) =>
        canAssign && cityOptions.length > 0 ? (
          <CityEditor
            userId={p.userId}
            name={p.displayName ?? p.userId}
            cities={p.cities}
            allCities={p.allCities}
            widening={p.widening !== null}
            options={cityOptions}
          />
        ) : p.allCities ? (
          'Every city'
        ) : (
          p.cities.map(cityName).join(', ')
        ),
    },
    {
      key: 'disable',
      header: 'Access',
      render: (p) =>
        p.disableHref ? (
          <DialogLink
            href={p.disableHref}
            dialog={`disable:${p.userId}`}
            tone="outline"
            size="sm"
            label={`Disable ${p.displayName ?? p.userId}`}
          >
            Disable
          </DialogLink>
        ) : null,
      width: '7rem',
    },
  ];
  return (
    <Table
      caption="Staff"
      columns={columns}
      rows={people}
      getRowId={(p) => p.userId}
      empty={
        <EmptyState title="No staff yet" body="Provision the first admin with pnpm staff:create." />
      }
    />
  );
}
