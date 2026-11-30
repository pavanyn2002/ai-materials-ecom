// Load an anchor seller's range (catalogue.md §4, D16; ops-projects-catalogue.md, FS-05): a JSON
// file of up to 200 products, checked first and then imported as drafts, each row's outcome shown.
// For staff with `catalogue:manage`; products are then reviewed and published one by one.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { OpsHead, Page, TEXT_LINK } from '../../../../components/ds';
import { Card } from '../../../../components/kit';
import { can, requireStaff } from '../../../../lib/server';
import { CatalogueTabs } from '../tabs';
import { ImportForm } from './import-form';

export const metadata: Metadata = { title: 'Load a range' };

export default async function ImportPage() {
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:manage')) notFound();
  return (
    <Page>
      <CatalogueTabs current="import" />
      <OpsHead
        title="Load a range"
        lede={
          <>
            How Ops load an anchor seller’s range in one go. Every product lands as a draft for
            review in{' '}
            <Link href="/catalogue/products" className={TEXT_LINK}>
              Products
            </Link>
            ; a second load with the same slugs updates them.
          </>
        }
      />
      <Card>
        <ImportForm />
      </Card>
    </Page>
  );
}
