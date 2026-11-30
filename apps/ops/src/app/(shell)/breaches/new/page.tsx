// Recording a personal-data breach (dpdp-loose-ends.md §8). Its clocks run from when the platform
// became aware of it, so that is asked for. Kinds and counts of people only, never their names.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  CHECK,
  CHECK_BOX,
  FIELDSET,
  LEGEND,
  OpsHead,
  Page,
  Surface,
} from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Button, Input, TextArea } from '../../../../components/kit';
import {
  CATEGORY_LABEL,
  PRINCIPAL_LABEL,
  type DataCategory,
  type PrincipalKind,
} from '../../../../lib/breaches';
import { can, requireStaff } from '../../../../lib/server';
import { recordBreach } from './actions';

export const metadata: Metadata = { title: 'Record a breach' };

function Choices<K extends string>({
  legend,
  name,
  labels,
}: {
  legend: string;
  name: string;
  labels: Record<K, string>;
}) {
  return (
    <fieldset className={`${FIELDSET} w-full`}>
      <legend className={LEGEND}>{legend}</legend>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {(Object.keys(labels) as K[]).map((key) => (
          <label key={key} className={CHECK}>
            <input type="checkbox" name={name} value={key} className={CHECK_BOX} /> {labels[key]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export default async function NewBreachPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'privacy:breaches:manage')) notFound();
  const query = await searchParams;
  return (
    <Page narrow>
      <OpsHead
        back={{ href: '/breaches', label: 'Personal-data breaches' }}
        title="Record a breach"
        lede="Record it as soon as you become aware of it: the Board's and the people's clocks run from then, not from now. Follow the runbook alongside."
      />
      <Flash error={one(query.error)} />
      <Surface>
        <form action={recordBreach} className="flex flex-col items-start gap-4">
          <Input
            label="Title"
            name="title"
            required
            minLength={2}
            maxLength={200}
            hint="One line naming it, e.g. “Project pages shown to another customer”."
            fieldClassName="w-full"
          />
          <TextArea
            label="What happened"
            name="summary"
            required
            minLength={10}
            maxLength={4000}
            rows={5}
            hint="What happened and how it was found. Kinds and counts of people only: never their names or contact details."
            fieldClassName="w-full"
          />
          <Input
            label="Became aware at (IST)"
            name="awareAt"
            type="datetime-local"
            required
            fieldClassName="w-full sm:w-72"
          />
          <div className="grid w-full grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Started at (IST, if known)" name="startedAt" type="datetime-local" />
            <Input label="Contained at (IST, if done)" name="containedAt" type="datetime-local" />
          </div>
          <Choices<DataCategory>
            legend="What data it affected"
            name="categories"
            labels={CATEGORY_LABEL}
          />
          <Choices<PrincipalKind>
            legend="Whose data"
            name="principalKinds"
            labels={PRINCIPAL_LABEL}
          />
          <Input
            label="People affected (if counted)"
            name="affectedCount"
            inputMode="numeric"
            pattern="\d{1,10}"
            hint="Count them by id from the database or the logs; leave empty until counted."
            fieldClassName="w-full sm:w-72"
          />
          <Button type="submit">Record the breach</Button>
        </form>
      </Surface>
    </Page>
  );
}
