// One promotion (promotions.md §2, §3, §6, P7): its terms, its budget as spent and reserved, and
// for staff with promotions:manage its moves (activate, pause, resume, end) and the change its
// state allows: every term of a draft; only the name, a later end and a higher budget once running.
// In the admin's record look (TF-UI-40): its status beside the title, its moves in a side
// column from a wide screen.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  CODE,
  HINT,
  OpsHead,
  Page,
  RECORD_COLUMN,
  RECORD_LAYOUT,
} from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { Card } from '../../../../../components/kit';
import { categoryPaths } from '../../../../../lib/catalogue';
import { placementOptions } from '../../../../../lib/collections';
import { isRunning, KINDS, PROMOTION_ID } from '../../../../../lib/promotions';
import { can, coreApi, requireStaff } from '../../../../../lib/server';
import { peopleNames } from '../../../../../lib/staff-names';
import { categoriesFor } from '../data';
import {
  BudgetFacts,
  MoveForms,
  PromotionForm,
  RunningForm,
  StatusBadge,
  TermsFacts,
} from '../parts';

export const metadata: Metadata = { title: 'Promotion' };

export default async function PromotionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'pricing:read')) notFound();
  const { id } = await params;
  if (!PROMOTION_ID.test(id)) notFound();
  const query = await searchParams;
  const [res, categories] = await Promise.all([
    coreApi(staff.token).GET('/admin/pricing/promotions/{id}', { params: { path: { id } } }),
    categoriesFor(staff),
  ]);
  if (res.response.status === 404) notFound();
  if (!res.data) throw new Error(`promotion: HTTP ${res.response.status}`);
  const promotion = res.data;
  const canManage = can(staff, 'promotions:manage');
  // Who made it, and the one customer it is for, by name rather than by id.
  const names = await peopleNames(staff, [promotion.createdBy, promotion.ownerRef]);
  const running = isRunning(promotion.status);
  const now = new Date();
  return (
    <Page>
      <OpsHead
        back={{ href: '/admin/promotions', label: 'Promotions' }}
        title={promotion.name}
        eyebrow={<StatusBadge status={promotion.status} />}
        meta={
          <>
            {KINDS[promotion.kind]}
            {promotion.code && (
              <>
                {' '}
                <code className={CODE}>{promotion.code}</code>
              </>
            )}{' '}
            · <code className={CODE}>{promotion.id}</code> · version {promotion.version}
          </>
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <div className={RECORD_LAYOUT}>
        <div className={RECORD_COLUMN}>
          <Card title="Terms">
            <TermsFacts
              promotion={promotion}
              paths={categories ? categoryPaths(categories) : null}
              now={now}
              names={names}
            />
          </Card>
          <Card
            title="Budget"
            description="Spent is what paid checkouts took, less what refunds gave back; reserved is held by checkouts not yet paid, and comes back if they lapse."
          >
            <BudgetFacts promotion={promotion} />
          </Card>
          {canManage && promotion.status !== 'ended' && (
            <Card
              id="change"
              className="scroll-mt-6"
              title={running ? 'Change it while it runs' : 'Change the draft'}
              description={
                running
                  ? 'Customers were promised its terms, so only its name, a later end and a higher budget can change. Pause or end it to stop it.'
                  : 'Every term can change until it is activated.'
              }
            >
              {running ? (
                <RunningForm promotion={promotion} />
              ) : (
                <PromotionForm
                  promotion={promotion}
                  categories={
                    categories
                      ? placementOptions(categories, promotion.scope.categories ?? [])
                      : null
                  }
                />
              )}
            </Card>
          )}
        </div>
        <aside className={RECORD_COLUMN} aria-label="Status and steps">
          <Card title="Status">
            {canManage ? (
              <MoveForms promotion={promotion} />
            ) : (
              <p className={HINT}>Your role can see this promotion but not change it.</p>
            )}
          </Card>
        </aside>
      </div>
    </Page>
  );
}
