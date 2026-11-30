// Handoffs through Communications' consumer (docs/design/handoff-notifications.md §5, §7, FG-10):
// an organisation's handoff reaches its owners once, rendered with its link; a lifecycle one
// follows the person's preferences and waits out the quiet hours, as every other message does.
import { TemplateVersionPublishedV1 } from '@platform/contracts';
import { newId } from '@platform/kernel';
import { consumeEvent } from '@platform/outbox';
import { asc } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { channelDeliveries, notifications } from '../src/db/schema';
import { handleTemplateEvent } from '../src/read-model';
import { startHarness, USER_ID, type Harness } from './harness';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});

const OWNER_ORG = 'org_01M4T0000000000000000RENT1';
const VENDOR_ORG = 'org_01M4T0000000000000000VEND1';
const contact = (ref: string) => ({
  ref,
  userId: USER_ID,
  email: 'owner@example.com',
  phone: '+919900000001',
});

const schema = {
  type: 'object',
  required: ['brand', 'link'],
  properties: { brand: { type: 'object' }, link: { type: 'string' } },
};
const template = (category: string, text: string) => ({
  content: {
    category,
    channels: {
      push: { title: '{{brand.name}}', body: text },
      email: {
        subject: '{{brand.name}}: handoff',
        body: `<p>${text}</p><p><a href="{{link}}">Open</a></p>`,
      },
    },
  },
  variablesSchema: schema,
});

async function publish(key: string, t: { content: object; variablesSchema: object }) {
  await consumeEvent(h.service.db, {
    consumer: 'comms',
    raw: TemplateVersionPublishedV1.schema.parse({
      id: newId('evt'),
      type: 'templates.version.published.v1',
      occurredAt: h.clock.now().toISOString(),
      producer: 'core-api',
      data: {
        templateId: 'tpl_01M4T000000000000000000TPL',
        key,
        type: 'message',
        version: 1,
        ownerKind: 'platform',
        ownerId: '',
        ...t,
      },
    }),
    handle: (event, tx) => handleTemplateEvent(tx, event, h.clock),
  });
}

const deliver = (raw: object) =>
  consumeEvent(h.service.db, {
    consumer: 'comms',
    raw,
    prepare: (event) => h.notifier.recipientsOf(event),
    handle: (event, tx, recipients) =>
      h.notifier.handle(tx, event, recipients).then(() => undefined),
  });

const envelope = (type: string, data: object, id: string = newId('evt')) => ({
  id,
  type,
  occurredAt: h.clock.now().toISOString(),
  producer: 'core-api',
  data,
});

const rentalRequested = (id?: string) =>
  envelope(
    'rentals.booking.moved.v1',
    {
      bookingId: 'rqb_01M4T000000000000000000001',
      equipmentId: 'rqe_01M4T000000000000000000001',
      ownerOrgId: OWNER_ORG,
      renterId: 'usr_01M4T00000000000000RENTER',
      from: null,
      to: 'requested',
      cancelledBy: null,
      claimPaise: null,
      refundedPaise: '0',
      retainedPaise: '0',
    },
    id,
  );
const snagClosed = () =>
  envelope('projects.snag.moved.v1', {
    projectId: 'prj_01M4T000000000000000000001',
    snagId: 'psn_01M4T000000000000000000001',
    milestoneId: 'pms_01M4T000000000000000000001',
    customerId: 'usr_01M4T00000000000000CUSTOM',
    vendorOrgId: VENDOR_ORG,
    from: 'fixed',
    to: 'closed',
    by: 'customer',
  });

const deliveries = () =>
  h.service.db.select().from(channelDeliveries).orderBy(asc(channelDeliveries.channel));

beforeEach(async () => {
  await h.reset();
  await publish(
    'rental.booking_requested',
    template('transactional', 'Someone asked to hire your machine.'),
  );
  await publish('project.snag_closed', template('lifecycle', 'A snag on your project is closed.'));
  h.people.set(OWNER_ORG, [contact(OWNER_ORG)]);
  h.people.set(VENDOR_ORG, [contact(VENDOR_ORG)]);
  // Each attempt looks the owner's address up again, by the user the organisation resolved to.
  h.people.set(USER_ID, [contact(USER_ID)]);
});

describe('a handoff to an organisation (H1)', () => {
  it('reaches its owner once, with the link to the booking in Seller Hub', async () => {
    const id = newId('evt');
    expect(await deliver(rentalRequested(id))).toBe('handled');
    expect(await deliver(rentalRequested(id))).toBe('duplicate');
    const [notification, ...more] = await h.service.db.select().from(notifications);
    expect(more).toEqual([]);
    expect(notification).toMatchObject({
      templateKey: 'rental.booking_requested',
      recipientRef: USER_ID,
    });
    expect((await deliveries()).map((d) => d.channel)).toEqual(['email']);
    expect(await h.dispatcher.dispatchDue()).toBe(1);
    expect(h.channels.email.sent[0]?.to).toBe('owner@example.com');
    expect(h.channels.email.sent[0]?.body).toContain(
      'https://seller.brand.example/rentals/bookings/rqb_01M4T000000000000000000001',
    );
  });
});

describe('a lifecycle handoff (H7, §7)', () => {
  it('waits out the quiet hours', async () => {
    h.clock.set(new Date('2026-10-13T16:30:00.000Z')); // 22:00 IST
    await deliver(snagClosed());
    const [email] = await deliveries();
    expect(email?.nextAttemptAt?.getTime()).toBeGreaterThanOrEqual(
      new Date('2026-10-14T02:30:00.000Z').getTime(),
    );
    expect(await h.dispatcher.dispatchDue()).toBe(0);
  });

  it('is not sent on a channel the person switched off', async () => {
    const off = await h.client('user-1').PUT('/v1/me/preferences', {
      body: { preferences: [{ category: 'lifecycle', channel: 'email', enabled: false }] } as never,
    });
    expect(off.response.status).toBe(204);
    await deliver(snagClosed());
    expect(await deliveries()).toEqual([]);
  });
});
