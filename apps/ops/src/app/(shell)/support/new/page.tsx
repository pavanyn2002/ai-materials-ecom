import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { FIELDSET, LEGEND, OpsHead, Page, Surface } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Button, Input, Select, TextArea } from '../../../../components/kit';
import { can, requireStaff } from '../../../../lib/server';
import { CHANNELS, KINDS, type Channel, type TicketKind } from '../../../../lib/support';
import { logTicket } from './actions';

export const metadata: Metadata = { title: 'Log a ticket' };

/** Staff log what arrived elsewhere; a web ticket is the customer's own. */
const CHANNEL_OPTIONS = (['phone', 'whatsapp', 'sms', 'email', 'staff', 'nch'] as Channel[]).map(
  (c) => ({
    value: c,
    label: CHANNELS[c],
  }),
);

export default async function LogTicketPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'support:manage')) notFound();
  const query = await searchParams;
  return (
    <Page narrow>
      <OpsHead
        // OpsHead puts the arrow in the link's name, as the crumb had it ("← …").
        back={{
          href: '/support',
          label: 'Support desk',
        }}
        title="Log a ticket"
        lede="From a call, a WhatsApp or SMS conversation, or an email. Deadlines run from now."
      />
      <Flash error={one(query.error)} />
      <Surface>
        <form action={logTicket} className="flex flex-col items-start gap-4">
          <Select
            label="Kind"
            name="kind"
            defaultValue="question"
            options={(Object.keys(KINDS) as TicketKind[]).map((k) => ({
              value: k,
              label: KINDS[k],
            }))}
            fieldClassName="w-full sm:w-72"
          />
          <Select
            label="Channel"
            name="channel"
            defaultValue="phone"
            options={CHANNEL_OPTIONS}
            fieldClassName="w-full sm:w-72"
          />
          <Input
            label="NCH docket number"
            name="externalRef"
            maxLength={40}
            hint="Only for a complaint the National Consumer Helpline forwarded: log it as a grievance on the channel National Consumer Helpline."
            fieldClassName="w-full"
          />
          <Input
            label="Customer id (optional)"
            name="customerId"
            placeholder="usr_…"
            maxLength={40}
            hint="Find it with Search by the caller’s phone or email. Leave empty for an unknown caller: they cannot be replied to."
            fieldClassName="w-full"
          />
          <Input
            label="Subject"
            name="subject"
            required
            minLength={3}
            maxLength={200}
            fieldClassName="w-full"
          />
          <TextArea
            label="What they said"
            name="message"
            required
            minLength={2}
            maxLength={4000}
            rows={5}
            fieldClassName="w-full"
          />
          <fieldset className={`${FIELDSET} w-full`}>
            <legend className={LEGEND}>
              Links (optional; a customer’s ticket links only their own)
            </legend>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input label="Project (prj_…)" name="projectId" maxLength={40} />
              <Input
                label="Milestone (pms_…), with its project"
                name="milestoneId"
                maxLength={40}
              />
              <Input label="Quick job (qjb_…)" name="quickJobId" maxLength={40} />
              <Input label="Materials order (mto_…)" name="orderId" maxLength={40} />
              <Input label="Payment hold" name="holdId" maxLength={64} />
              <Input label="Conversation" name="conversationId" maxLength={64} />
            </div>
          </fieldset>
          <Button type="submit">Log the ticket</Button>
        </form>
      </Surface>
    </Page>
  );
}
