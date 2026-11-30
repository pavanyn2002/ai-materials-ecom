// Recording a court's or a government's order, or a person's urgent complaint
// (intermediary-takedowns.md §8). Its clock runs from when it was received, so that is asked for.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { FIELDSET, LEGEND, OpsHead, Page, Surface } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Button, Input, Select, TextArea } from '../../../../components/kit';
import { can, requireStaff } from '../../../../lib/server';
import { TAKEDOWN_KIND, TARGET_KIND, type TakedownKind } from '../../../../lib/takedowns';
import { recordTakedown } from './actions';

export const metadata: Metadata = { title: 'Record a takedown order' };

const KIND_OPTIONS = (Object.keys(TAKEDOWN_KIND) as TakedownKind[]).map((k) => ({
  value: k,
  label: `${TAKEDOWN_KIND[k].label} (${TAKEDOWN_KIND[k].rule})`,
}));

const PREFIXES = Object.values(TARGET_KIND)
  .map((k) => `${k.prefix}_ ${k.label.toLowerCase()}`)
  .join('; ');

export default async function NewTakedownPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'takedowns:manage')) notFound();
  const query = await searchParams;
  return (
    <Page narrow>
      <OpsHead
        back={{ href: '/takedowns', label: 'Takedown orders' }}
        title="Record a takedown order"
        lede="Record it as soon as it arrives. Its deadline runs from when it was received, not from now."
      />
      <Flash error={one(query.error)} />
      <Surface>
        <form action={recordTakedown} className="flex flex-col items-start gap-4">
          <Select
            label="Kind"
            name="kind"
            defaultValue="court_order"
            options={KIND_OPTIONS}
            fieldClassName="w-full"
          />
          <Input
            label="From"
            name="source"
            required
            minLength={2}
            maxLength={200}
            hint="The court, or the agency and the provision it cites; for a complaint, “Individual complaint”."
            fieldClassName="w-full"
          />
          <Input
            label="Reference"
            name="reference"
            required
            minLength={2}
            maxLength={100}
            hint="The order’s or complaint’s number or date, as written."
            fieldClassName="w-full sm:w-96"
          />
          <Input
            label="Received at (IST)"
            name="receivedAt"
            type="datetime-local"
            required
            fieldClassName="w-full sm:w-72"
          />
          <fieldset className={`${FIELDSET} w-full`}>
            <legend className={LEGEND}>Where the reply goes</legend>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input label="Name" name="requesterName" required minLength={2} maxLength={200} />
              <Input
                label="Email or postal address"
                name="requesterContact"
                required
                minLength={3}
                maxLength={300}
              />
            </div>
          </fieldset>
          <TextArea
            label="What the order says (optional)"
            name="details"
            maxLength={2000}
            rows={3}
            fieldClassName="w-full"
          />
          <TextArea
            label="Content to remove"
            name="targets"
            required
            rows={5}
            hint={`One id per line, then how the order names it if you like (a link). Ids: ${PREFIXES}. At most 25.`}
            fieldClassName="w-full"
          />
          <Button type="submit">Record the order</Button>
        </form>
      </Surface>
    </Page>
  );
}
