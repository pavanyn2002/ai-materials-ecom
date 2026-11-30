// Cities (docs/design/cities.md §4.4): the registry with each city's readiness (its state's GSTIN,
// its service area, packages priced there), and for admins adding, editing, launching and pausing.
// The GSTIN itself is a dated legal setting, set in Settings › Brand › Legal entity by state.
// In the admin's list-and-modal look (TF-UI-31): the cities in a
// list card, adding one and changing a city's area each in a dialog the URL opens.
import { stateNameIn } from '@platform/contracts/gst-states';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CODE, HINT, ListCard, OpsHead, Page, ROW_LINK } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Badge, Button, EmptyState, Input, Select, TableScroll } from '../../../../components/kit';
import {
  DIALOG_FORM,
  DialogActions,
  DialogLink,
  RouteDialog,
} from '../../../../components/route-dialog';
import { readinessGaps, stateOptions, statesFrom, STATUS_BADGE } from '../../../../lib/cities';
import { dialogHref, dialogKey, openDialog } from '../../../../lib/dialog';
import { errorCode } from '../../../../lib/messages';
import { can, coreApi, publicSettings, requireStaff } from '../../../../lib/server';
import { createCity, moveCity, saveCityArea } from './actions';

export const metadata: Metadata = { title: 'Cities' };

const PATH = '/admin/cities';
/** Where a state's GSTIN is set: the legal entity's settings, scoped `state:<code>`. */
const LEGAL = '/settings/brand-legal-entity';
const ADD = 'add';
const AREA = 'area';

export default async function CitiesPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'cities:read')) notFound();
  const query = await searchParams;
  const [res, values] = await Promise.all([
    coreApi(staff.token).GET('/admin/cities'),
    publicSettings(),
  ]);
  // The GST states in force (adaptability.md §4.1), the shipped list when core-api has none.
  const states = statesFrom(values);
  const rows = res.data?.cities ?? [];
  const canManage = can(staff, 'cities:manage');
  const live = rows.filter((r) => r.city.status === 'live').length;
  const open = canManage ? openDialog(query) : undefined;
  const closeHref = dialogHref(PATH, query);
  const editing = rows.find((r) => open === dialogKey(AREA, r.city.slug))?.city;

  return (
    <Page>
      <OpsHead
        title="Cities"
        lede="Where the platform works. A city launches once the platform has a GSTIN in its state; work there is then invoiced from that GSTIN, and its suppliers’ TCS is filed in that state’s GSTR-8. A place belongs to the city whose PIN prefixes hold its PIN code."
        counts={[
          { key: 'live', value: live, label: 'live' },
          { key: 'not-live', value: rows.length - live, label: 'not live' },
        ]}
        actions={
          canManage ? (
            <DialogLink href={dialogHref(PATH, query, ADD)} dialog={ADD}>
              Add a city
            </DialogLink>
          ) : null
        }
      />
      <Flash
        notice={one(query.notice)}
        error={one(query.error) ?? (res.error ? errorCode(res.error) : undefined)}
      />
      <ListCard>
        {rows.length === 0 ? (
          <EmptyState title="No cities" body="The registry is unavailable for a moment." />
        ) : (
          <TableScroll label={`Cities: ${rows.length}`}>
            <table>
              <caption>Cities: {rows.length}</caption>
              <thead>
                <tr>
                  <th scope="col">City</th>
                  <th scope="col">Status</th>
                  <th scope="col">GSTIN in its state</th>
                  <th scope="col">Service area</th>
                  <th scope="col" data-align="end">
                    Packages
                  </th>
                  {canManage && <th scope="col">Launch</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const badge = STATUS_BADGE[r.city.status];
                  const gaps = readinessGaps(r);
                  const area = dialogKey(AREA, r.city.slug);
                  return (
                    <tr key={r.city.slug} data-city={r.city.slug}>
                      <td>
                        <span className="font-semibold">{r.city.name}</span>
                        <span className={`block ${HINT}`}>
                          {stateNameIn(states, r.city.stateCode)} ({r.city.stateCode}) ·{' '}
                          <code className={CODE}>{r.city.slug}</code>
                        </span>
                      </td>
                      <td>
                        <Badge tone={badge.tone}>{badge.label}</Badge>
                      </td>
                      <td>
                        {r.registration ? (
                          <code className={CODE}>{r.registration.gstin}</code>
                        ) : (
                          <Link href={LEGAL} className={ROW_LINK}>
                            Not registered: add it
                          </Link>
                        )}
                        {gaps.length > 0 && (
                          <ul className={`mt-1 flex flex-col gap-0.5 ${HINT}`}>
                            {gaps.map((g) => (
                              <li key={g}>{g}</li>
                            ))}
                          </ul>
                        )}
                      </td>
                      <td>
                        <div className="flex flex-col items-start gap-2">
                          <span>{r.city.pincodePrefixes.join(', ') || 'By name only'}</span>
                          {canManage && (
                            <DialogLink
                              href={dialogHref(PATH, query, area)}
                              dialog={area}
                              tone="outline"
                              size="sm"
                              label={`Change area of ${r.city.name}`}
                            >
                              Change area
                            </DialogLink>
                          )}
                        </div>
                      </td>
                      <td data-align="end">{r.packages ?? '—'}</td>
                      {canManage && (
                        <td>
                          <form action={moveCity}>
                            <input type="hidden" name="slug" value={r.city.slug} />
                            <input type="hidden" name="version" value={r.city.version} />
                            {r.city.status === 'live' ? (
                              <Button
                                type="submit"
                                name="status"
                                value="paused"
                                size="sm"
                                variant="secondary"
                              >
                                Pause {r.city.name}
                              </Button>
                            ) : (
                              <Button type="submit" name="status" value="live" size="sm">
                                {r.city.status === 'paused' ? 'Resume' : 'Launch'} {r.city.name}
                              </Button>
                            )}
                          </form>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableScroll>
        )}
      </ListCard>
      {open === ADD && (
        <RouteDialog
          dialog={ADD}
          title="Add a city"
          description="A new city is coming soon until it launches. Its short name is its page’s address and never changes."
          closeHref={closeHref}
        >
          <form action={createCity} className={DIALOG_FORM}>
            <Input
              label="Short name"
              name="slug"
              required
              minLength={2}
              maxLength={40}
              pattern="[a-z]+(-[a-z]+)*"
              placeholder="navi-mumbai"
              hint="Lowercase words joined by hyphens: the page /navi-mumbai."
            />
            <Input label="Name" name="name" required minLength={2} maxLength={80} />
            <Select
              label="State"
              name="stateCode"
              required
              options={stateOptions(states)}
              placeholder="Choose a state"
            />
            <Input
              label="PIN prefixes"
              name="prefixes"
              maxLength={400}
              placeholder="400, 410"
              hint="3 to 6 digits each, separated by commas; none may overlap another city’s."
            />
            <DialogActions closeHref={closeHref}>
              <Button type="submit">Add city</Button>
            </DialogActions>
          </form>
        </RouteDialog>
      )}
      {editing && (
        <RouteDialog
          dialog={dialogKey(AREA, editing.slug)}
          title={`Service area of ${editing.name}`}
          description="A place belongs to the city whose PIN prefixes hold its PIN code. None: the city is found by name only."
          closeHref={closeHref}
        >
          <form action={saveCityArea} className={DIALOG_FORM}>
            <input type="hidden" name="slug" value={editing.slug} />
            <input type="hidden" name="version" value={editing.version} />
            <Input
              label={`PIN prefixes for ${editing.name}`}
              name="prefixes"
              defaultValue={editing.pincodePrefixes.join(', ')}
              maxLength={400}
              hint="3 to 6 digits each, separated by commas; none may overlap another city’s."
            />
            <DialogActions closeHref={closeHref}>
              <Button type="submit">Save area</Button>
            </DialogActions>
          </form>
        </RouteDialog>
      )}
    </Page>
  );
}
