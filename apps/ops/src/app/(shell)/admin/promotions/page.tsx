// Promotions (promotions.md §1, §3, §6): every coupon code, automatic discount and first-order offer
// on marketplace goods, with its budget as spent and reserved and its uses. Everyone who reads
// pricing sees them; promotions:manage makes, changes and runs them.
// In the admin's look (TF-UI-40): the promotions in a list card, a new one on its own page.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ListCard, OpsHead, Page, opsCta } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Button, Card, EmptyState, ErrorState, Input } from '../../../../components/kit';
import { errorCode } from '../../../../lib/messages';
import { isRunning } from '../../../../lib/promotions';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { endSellerPromotion } from './actions';
import { PromotionsTable } from './parts';

export const metadata: Metadata = { title: 'Promotions' };

export default async function PromotionsPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'pricing:read')) notFound();
  const query = await searchParams;
  const { data, error } = await coreApi(staff.token).GET('/admin/pricing/promotions');
  const promotions = data?.promotions ?? [];
  const canManage = can(staff, 'promotions:manage');
  return (
    <Page>
      <OpsHead
        title="Promotions"
        lede="Coupon codes, automatic discounts and first-order offers on marketplace goods. The platform pays each discount: the seller’s order, invoice and payout stay at the offer price. A promotion is given only while active, between its start and its end, and never beyond its budget or limits."
        counts={
          data
            ? [
                {
                  key: 'running',
                  value: promotions.filter((p) => isRunning(p.status)).length,
                  label: 'running',
                },
              ]
            : []
        }
        actions={
          canManage ? (
            <Link href="/admin/promotions/new" className={opsCta('brand')}>
              New promotion
            </Link>
          ) : null
        }
      />
      <Flash
        notice={one(query.notice)}
        error={one(query.error) ?? (error ? errorCode(error) : undefined)}
      />
      <ListCard>
        {!data ? (
          <ErrorState
            title="Promotions did not load"
            body="Nothing was changed. Refresh to try again."
          />
        ) : promotions.length === 0 ? (
          <EmptyState
            title="No promotions yet"
            body={
              canManage
                ? 'Make one with New promotion: it starts as a draft, and customers get it once you activate it.'
                : 'An admin makes them.'
            }
          />
        ) : (
          <PromotionsTable promotions={promotions} now={new Date()} />
        )}
      </ListCard>
      {canManage && (
        <Card
          id="seller-promotion"
          title="End a seller’s promotion"
          description="Sellers run their own discounts and coupons in Seller Hub; we do not see or change them. When one must stop (a complaint, a misleading offer), end it by the id the seller or the customer gives. The seller sees it ended; your reason is kept in the audit."
        >
          <form action={endSellerPromotion} className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Promotion id"
              name="sellerPromotionId"
              required
              pattern="prm_[0-9A-HJKMNP-TV-Z]{26}"
              placeholder="prm_…"
            />
            <Input label="Why" name="reason" required minLength={3} maxLength={500} />
            <div className="sm:col-span-2">
              <Button type="submit" variant="danger">
                End the seller’s promotion
              </Button>
            </div>
          </form>
        </Card>
      )}
    </Page>
  );
}
