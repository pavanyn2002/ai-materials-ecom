// One record's custom fields (adaptability.md §6.1, R3-25), for record types without a page of
// their own in Ops (quick jobs live in a queue): the generic section, with the way back to the list.
// In the admin's look (TF-UI-40): the admin's page head with its way back.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CODE, OpsHead, Page } from '../../../../../components/ds';
import { CustomFieldsSection } from '../../../../../components/custom-fields';
import { RECORD_ID, recordTypeOf } from '../../../../../lib/custom-fields';
import { can, requireStaff } from '../../../../../lib/server';

export const metadata: Metadata = { title: 'Custom fields' };

export default async function RecordCustomFields({
  params,
}: {
  params: Promise<{ recordType: string; id: string }>;
}) {
  const staff = await requireStaff();
  const { recordType, id } = await params;
  const record = recordTypeOf(recordType);
  if (!record || !RECORD_ID.test(id) || !can(staff, record.staffRead)) notFound();
  return (
    <Page>
      <OpsHead
        back={{ href: record.list, label: record.label }}
        title={
          <>
            Custom fields of <code className={CODE}>{id}</code>
          </>
        }
      />
      <CustomFieldsSection
        staff={staff}
        recordType={record.name}
        recordId={id}
        returnTo={`/custom-fields/${record.name}/${id}`}
      />
    </Page>
  );
}
