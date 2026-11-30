// A new promotion (promotions.md §2, §6): its terms, saved as a draft; it is activated from its own
// page. Only for staff with promotions:manage.
// In the admin's look (TF-UI-40): the terms in one card at a form's reading width.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { OpsHead, Page } from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { Card } from '../../../../../components/kit';
import { placementOptions } from '../../../../../lib/collections';
import { can, requireStaff } from '../../../../../lib/server';
import { categoriesFor } from '../data';
import { PromotionForm } from '../parts';

export const metadata: Metadata = { title: 'New promotion' };

export default async function NewPromotionPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'promotions:manage')) notFound();
  const query = await searchParams;
  const categories = await categoriesFor(staff);
  return (
    <Page narrow>
      <OpsHead
        back={{ href: '/admin/promotions', label: 'Promotions' }}
        title="New promotion"
        lede="It starts as a draft: nothing is given until you activate it. Once it runs, its discount, scope and dates are frozen; only its name, a later end and a higher budget can change."
      />
      <Flash error={one(query.error)} />
      <Card title="Terms">
        <PromotionForm categories={categories ? placementOptions(categories, []) : null} />
      </Card>
    </Page>
  );
}
