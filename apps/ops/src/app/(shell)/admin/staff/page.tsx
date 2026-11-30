// Staff and their roles and cities (cities.md C7), from Identity, and disabling someone (identity.md
// §5, FS-03) in a dialog that says what it does first. The admin's look (TF-UI-30): the head with
// the count beside the title, the people in a list card.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ListCard, OpsHead, Page } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Badge, Button } from '../../../../components/kit';
import { DialogActions, RouteDialog } from '../../../../components/route-dialog';
import { dialogHref, dialogKey, openDialog } from '../../../../lib/dialog';
import { canDisable } from '../../../../lib/people';
import { can, coreApi, identity, requireStaff } from '../../../../lib/server';
import { disableStaff } from './actions';
import { StaffTable } from './staff-table';

const PATH = '/admin/staff';
const DISABLE = 'disable';

export const metadata: Metadata = { title: 'Staff and roles' };

export default async function StaffPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'staff:manage')) notFound();
  const query = await searchParams;
  const [res, registry] = await Promise.all([
    identity(staff.token).GET('/admin/staff'),
    // The cities a person may be limited to (cities.md C7); none listed when core-api is down.
    coreApi(staff.token)
      .GET('/v1/cities')
      .catch(() => null),
  ]);
  const cityOptions = (registry?.data?.cities ?? []).map((c) => ({ slug: c.slug, name: c.name }));
  if (!res.data) throw new Error(`staff: HTTP ${res.response.status}`);
  const people = [...res.data.staff]
    .sort((a, b) => (a.displayName ?? '').localeCompare(b.displayName ?? ''))
    .map((p) => ({
      ...p,
      disableHref: canDisable(p, staff.userId)
        ? dialogHref(PATH, query, dialogKey(DISABLE, p.userId))
        : null,
    }));
  const open = openDialog(query);
  const disabling = people.find((p) => p.disableHref && open === dialogKey(DISABLE, p.userId));
  const closeHref = dialogHref(PATH, query);
  return (
    <Page>
      <OpsHead
        title="Staff and roles"
        eyebrow={<Badge tone="info">{people.length} staff</Badge>}
        lede="Roles decide what each person can do in Ops and the services; cities limit their queues to those cities' work (none ticked: every city). Changes take effect at their next request and are written to the audit log."
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <ListCard>
        <StaffTable
          people={people}
          canAssign={can(staff, 'roles:assign')}
          cityOptions={cityOptions}
        />
      </ListCard>
      {disabling && (
        <RouteDialog
          dialog={dialogKey(DISABLE, disabling.userId)}
          title={`Disable ${disabling.displayName ?? disabling.userId}`}
          description="They are signed out of Ops and every service at once and cannot sign in again. Their roles and cities stay recorded. The audit log records that you did it. Identity keeps at least one admin."
          closeHref={closeHref}
        >
          <form action={disableStaff}>
            <input type="hidden" name="userId" value={disabling.userId} />
            <DialogActions closeHref={closeHref}>
              <Button type="submit" variant="danger">
                Disable
              </Button>
            </DialogActions>
          </form>
        </RouteDialog>
      )}
    </Page>
  );
}
