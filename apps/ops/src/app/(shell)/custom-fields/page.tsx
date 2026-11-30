// Custom fields by record type (adaptability.md §6.1, R3-25): the lists this staff member reads,
// each filtered by its records' custom fields; the fields themselves are defined under Customise.
// In the admin's look (TF-UI-40): the record types as rows of links in a list card.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ListCard, OpsHead, Page, ROW_LINK, TEXT_LINK } from '../../../components/ds';
import { CUSTOM_RECORDS } from '../../../lib/custom-fields';
import { opsPathOn } from '../../../lib/edition';
import { can, edition, requireStaff } from '../../../lib/server';

export const metadata: Metadata = { title: 'Custom fields' };

export default async function CustomFieldsIndex() {
  const [staff, view] = await Promise.all([requireStaff(), edition()]);
  // The record types of this edition's products (editions.md §4.4).
  const readable = CUSTOM_RECORDS.filter((r) => can(staff, r.staffRead) && opsPathOn(view, r.list));
  if (readable.length === 0) notFound();
  return (
    <Page>
      <OpsHead
        title="Custom fields"
        lede={
          <>
            Find records by the extra facts defined on them.
            {can(staff, 'customise:read') && (
              <>
                {' '}
                Fields are defined under{' '}
                <Link href="/settings/customise/custom_field" className={TEXT_LINK}>
                  Customise
                </Link>
                .
              </>
            )}
          </>
        }
      />
      <ListCard>
        <ul className="flex flex-col divide-y divide-border">
          {readable.map((r) => (
            <li key={r.name} className="px-5 py-3 text-sm">
              <Link href={`/custom-fields/${r.name}`} className={ROW_LINK}>
                {r.label}
              </Link>
            </li>
          ))}
        </ul>
      </ListCard>
    </Page>
  );
}
