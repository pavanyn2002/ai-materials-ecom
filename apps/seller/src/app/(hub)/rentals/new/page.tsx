// A new machine for hire (equipment-rental.md §4; TX-06 screens): saved as a draft, listed from its
// own page once its rates are right. Owners only.
import type { Metadata } from 'next';
import { HubHead, NotDone, Page, Panel } from '../../../../components/ds';
import { MachineForm } from '../../../../components/rental-forms';
import { errorOf } from '../../../../lib/rentals';
import { requireOwner } from '../../../../lib/session';
import { addMachine } from '../actions';

export const metadata: Metadata = { title: 'Add a machine' };

type Search = Promise<{ error?: string }>;

export default async function NewMachinePage({ searchParams }: { searchParams: Search }) {
  const search = await searchParams;
  await requireOwner('/rentals/new');
  return (
    <Page>
      <HubHead
        back={{ href: '/rentals', label: 'Machines for hire' }}
        title="Add a machine"
        lede="It is saved as a draft; list it when its rates are right."
      />
      <NotDone text={errorOf(search.error)} />
      <Panel id="machine" title="The machine">
        <MachineForm action={addMachine} submit="Save as a draft" />
      </Panel>
    </Page>
  );
}
