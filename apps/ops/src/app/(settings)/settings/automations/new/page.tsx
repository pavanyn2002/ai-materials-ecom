// A new automation (adaptability.md §6.3, R3-29): the rule builder, for staff who draft them.
// In the admin's look (TF-UI-40): the head with the way back, the builder on a white surface.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { OpsHead, Page, Surface } from '../../../../../components/ds';
import { mayDraft } from '../../../../../lib/customise';
import { requireStaff } from '../../../../../lib/server';
import { itemKinds } from '../../customise/data';
import { Unavailable } from '../../parts';
import { RuleBuilder } from '../builder';
import { automationTriggers, endpointsInForce, staffChoices } from '../data';

export const metadata: Metadata = { title: 'New automation' };

export default async function NewAutomation() {
  const staff = await requireStaff();
  const { kinds, failed } = await itemKinds(staff.token);
  if (failed) return <Unavailable title="New automation" />;
  const kind = kinds.find((k) => k.kind === 'automation');
  if (!kind || !mayDraft(kind, staff.permissions)) notFound();
  const [triggers, staffList, endpoints] = await Promise.all([
    automationTriggers(staff.token),
    staffChoices(staff),
    endpointsInForce(staff.token),
  ]);
  return (
    <Page>
      <OpsHead
        back={{ href: '/settings/automations', label: 'Automations' }}
        title="New automation"
        lede="Build the rule, dry-run it over the last seven days to see what it would have done, then save it. Nothing happens in a dry run."
      />
      <Surface>
        <RuleBuilder
          events={triggers.events}
          choices={{ staff: staffList, endpoints, coreFields: triggers.coreFields }}
        />
      </Surface>
    </Page>
  );
}
