// One warranty (warranties.md §4, W5; ops-projects-catalogue.md, FS-05): what it covers, for
// whom and until when, who gave it, its documents and invoices; for staff with
// `aftersales:manage`, void it in a dialog that says what happens. Read with `aftersales:read`.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CODE, HINT, OpsHead, Page, RECORD_COLUMN, ROW_LINK } from '../../../../../components/ds';
import { NameOrId } from '../../../../../components/person';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { Badge, Button, Card, TextArea } from '../../../../../components/kit';
import { Facts } from '../../../../../components/order-parts';
import {
  DIALOG_FORM,
  DialogActions,
  DialogLink,
  RouteDialog,
} from '../../../../../components/route-dialog';
import { dialogHref, openDialog } from '../../../../../lib/dialog';
import { rupees } from '../../../../../lib/money';
import { calendarDay, moment } from '../../../../../lib/orders';
import { mayVoid, sourceHref, WARRANTY_ID, warrantyHref } from '../../../../../lib/warranty';
import { can, coreApi, requireStaff } from '../../../../../lib/server';
import { peopleNames } from '../../../../../lib/staff-names';
import { voidWarranty } from './actions';

export const metadata: Metadata = { title: 'Warranty' };

const VOID = 'void';
const STATUS = {
  active: { label: 'Covered', tone: 'success' },
  expired: { label: 'Ended', tone: 'neutral' },
  void: { label: 'Void', tone: 'neutral' },
} as const;
const VOID_REASON = { returned: 'The goods were returned', ops: 'Voided by Ops' } as const;

export default async function WarrantyPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'aftersales:read')) notFound();
  const { id } = await params;
  if (!WARRANTY_ID.test(id)) notFound();
  const query = await searchParams;
  const res = await coreApi(staff.token).GET('/admin/warranties/{id}', {
    params: { path: { id } },
  });
  if (res.response.status === 404) notFound();
  if (!res.data) throw new Error(`warranty: HTTP ${res.response.status}`);
  const { warranty: w, party, documents, invoices } = res.data;
  // The customer by name where the viewer may read names (FI-15); it never rejects, and the id
  // shows instead.
  const names = await peopleNames(staff, [w.customerId]);
  const status = STATUS[w.status];
  const canVoid = can(staff, 'aftersales:manage') && mayVoid(w);
  const path = warrantyHref(w.id);
  const closeHref = dialogHref(path, query);
  const source = sourceHref(w.sourceKind, w.sourceId);
  return (
    <Page>
      <OpsHead
        back={{ href: '/aftersales', label: 'Aftersales' }}
        title={w.title}
        eyebrow={<Badge tone={status.tone}>{status.label}</Badge>}
        meta={`${calendarDay(w.startsOn)} to ${calendarDay(w.endsOn)} · ${w.months} months`}
        actions={
          canVoid ? (
            <DialogLink href={dialogHref(path, query, VOID)} dialog={VOID} tone="outline">
              Void the warranty
            </DialogLink>
          ) : undefined
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <div className={RECORD_COLUMN}>
        <Card title="The warranty">
          <Facts
            rows={[
              ['Kind', w.kind === 'product' ? 'Product' : 'Service'],
              [
                'From',
                source ? (
                  <Link key="s" href={source} className={ROW_LINK}>
                    <code className={CODE}>{w.sourceId}</code>
                  </Link>
                ) : (
                  <code key="s" className={CODE}>
                    {w.sourceId}
                  </code>
                ),
              ],
              ['Given by', party.name ?? party.orgId],
              ['Customer', <NameOrId key="c" id={w.customerId} name={names.get(w.customerId)} />],
              ['Covered now', w.covered ? 'Yes' : 'No'],
              ['Void because', w.voidReason ? VOID_REASON[w.voidReason] : null],
              ['Registered', moment(w.createdAt)],
            ]}
          />
          <p className="text-sm whitespace-pre-wrap text-ink">{w.terms}</p>
        </Card>
        <Card title="Documents and invoices">
          {documents.length === 0 && invoices.length === 0 ? (
            <p className={HINT}>None.</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm">
              {documents.map((d, i) => (
                <li key={d.id}>
                  {d.url ? (
                    <a href={d.url} rel="noopener noreferrer" className={ROW_LINK}>
                      Document {i + 1}
                    </a>
                  ) : (
                    `Document ${i + 1} (${d.status})`
                  )}
                </li>
              ))}
              {invoices.map((inv) => (
                <li key={inv.id}>
                  Invoice {inv.number}, {rupees(inv.totalPaise)}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      {openDialog(query) === VOID && canVoid && (
        <RouteDialog
          dialog={VOID}
          title={`Void ${w.title}`}
          description="The customer is no longer covered by it, and its documents can no longer change. The customer sees it as void; your reason is kept in the audit log. This cannot be undone."
          closeHref={closeHref}
        >
          <form action={voidWarranty} className={DIALOG_FORM}>
            <input type="hidden" name="warrantyId" value={w.id} />
            <TextArea label="Reason" name="reason" required minLength={3} maxLength={500} />
            <DialogActions closeHref={closeHref} cancelLabel="Keep it">
              <Button type="submit" variant="danger">
                Void the warranty
              </Button>
            </DialogActions>
          </form>
        </RouteDialog>
      )}
    </Page>
  );
}
