// Equipment rental through the API (docs/design/equipment-rental.md; TX-06): off until switched on
// per owner (I1); a machine listed with rates and kept by its owner alone; a calendar of free units
// and owner blocks; a quote and a booking the server prices (I3); units decided under the machine's
// lock (I2); the deposit held at Payments, found paid when read, lapsing and refunded once on a
// cancellation (I4, I5); a handover and a return with the person's own photos, each used once
// (I7); a return with no claim refunds the deposit; a claim accepted, left to its window or
// disputed to Ops (I9); each person sees only their own (I8).
import { randomUUID } from 'node:crypto';
import { newId } from '@platform/kernel';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  configValues,
  mediaObjects,
  outboxEvents,
  rentalBookings,
  rentalDisputes,
  rentalRecords,
} from './schema';
import { mediaPersonalData } from '../src/modules/media';
import { rentalsPersonalData } from '../src/modules/rentals';
import { ORG_B, startHarness, type Harness } from './harness';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const HOUR = 3_600_000;
const OWNER_USER = 'usr_01M4T0000000000000RENTAL1';
const RENTER_USER = 'usr_01M4T0000000000000000HOUSE';
const owner = () => h.client('rental-owner');
const rival = () => h.client('rental-owner-two');
const renter = () => h.client('household-owner');
const stranger = () => h.client('outsider');
const ops = () => h.client('staff-claims-second');

async function setting(key: string, value: unknown, scope = 'default') {
  h.clock.advance(1_000);
  const from = new Date(h.clock.now().getTime() - 60_000);
  await h.service.db.insert(configValues).values({
    id: newId('cfv'),
    key,
    scope,
    value,
    validFrom: from,
    status: 'active',
    approval: 'one',
    createdBy: 'system',
    createdAt: from,
    activatedBy: 'system',
    activatedAt: from,
  });
  await h.deps.settings.reload();
}
const switchOn = (orgId = ORG_B) => setting('rentals.hire.enabled', true, `party:${orgId}`);

const hoursFromNow = (n: number) => new Date(h.clock.now().getTime() + n * HOUR).toISOString();

const machineBody = (over: Record<string, unknown> = {}) => ({
  kind: 'excavator',
  title: 'JCB 3DX backhoe loader',
  units: 1,
  rateHourPaise: '150000',
  rateDayPaise: '1000000',
  operatorAvailable: true,
  operatorRateDayPaise: '200000',
  selfPickup: true,
  delivers: true,
  ...over,
});

async function createMachine(over: Record<string, unknown> = {}, client = owner(), orgId = ORG_B) {
  return client.POST('/v1/orgs/{orgId}/rentals/equipment', {
    params: { path: { orgId } },
    body: machineBody(over) as never,
  });
}

/** A listed machine of the anchor owner, with hire switched on. */
async function listedMachine(over: Record<string, unknown> = {}) {
  await switchOn();
  const made = await createMachine(over);
  expect(made.response.status, JSON.stringify(made.error)).toBe(201);
  const id = made.data!.id;
  const listed = await owner().POST('/v1/orgs/{orgId}/rentals/equipment/{id}/status', {
    params: { path: { orgId: ORG_B, id } },
    body: { status: 'listed' },
  });
  expect(listed.response.status, JSON.stringify(listed.error)).toBe(200);
  return id;
}

const asked = (over: Record<string, unknown> = {}) => ({
  unit: 'day',
  startsAt: hoursFromNow(24),
  endsAt: hoursFromNow(24 + 48),
  quantity: 1,
  withOperator: false,
  handoverMode: 'pickup',
  ...over,
});

function request(id: string, over: Record<string, unknown> = {}, client = renter()) {
  return client.POST('/v1/rentals/equipment/{id}/bookings', {
    params: { path: { id }, header: { 'idempotency-key': randomUUID() } },
    body: asked(over) as never,
  });
}

async function booked(machine: string, over: Record<string, unknown> = {}) {
  const res = await request(machine, over);
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!.id;
}

const confirm = (id: string) =>
  owner().POST('/v1/orgs/{orgId}/rentals/bookings/{id}/confirm', {
    params: { path: { orgId: ORG_B, id } },
  });

const mine = (id: string) =>
  renter().GET('/v1/rentals/bookings/{id}', { params: { path: { id } } });

/** The deposit paid at Payments, as its checkout would leave it. */
function pay(bookingId: string) {
  const intent = h.milestonePayments.intents.get(`rental-deposit:${bookingId}`);
  expect(intent, 'the deposit was opened').toBeDefined();
  intent!.status = 'captured';
}

/** A booking confirmed with its deposit held. */
async function heldBooking(over: Record<string, unknown> = {}, machineOver = {}) {
  const machine = await listedMachine(machineOver);
  const id = await booked(machine, over);
  expect((await confirm(id)).response.status).toBe(200);
  pay(id);
  expect((await mine(id)).data!.booking.status).toBe('confirmed');
  return { machine, id };
}

async function photo(userId: string) {
  const id = newId('med');
  await h.service.db.insert(mediaObjects).values({
    id,
    purpose: 'attachment',
    ownerKind: 'user',
    ownerId: userId,
    storageKey: `private/attachment/2026/10/${id}`,
    contentType: 'image/jpeg',
    sizeBytes: 1000,
    status: 'ready',
    createdBy: userId,
    createdAt: h.clock.now(),
    updatedAt: h.clock.now(),
  });
  return id;
}

const handOver = async (id: string, photos?: string[]) =>
  owner().POST('/v1/orgs/{orgId}/rentals/bookings/{id}/handover', {
    params: { path: { orgId: ORG_B, id } },
    body: {
      condition: 'good',
      hoursRun: 1200,
      photoMediaIds: photos ?? [await photo(OWNER_USER)],
    } as never,
  });

const giveBack = async (id: string, extra: Record<string, unknown> = {}) =>
  owner().POST('/v1/orgs/{orgId}/rentals/bookings/{id}/return', {
    params: { path: { orgId: ORG_B, id } },
    body: {
      condition: 'fair',
      hoursRun: 1230,
      photoMediaIds: [await photo(OWNER_USER)],
      ...extra,
    } as never,
  });

/** A machine out on hire: confirmed, deposit held, handed over. */
async function onHire(over: Record<string, unknown> = {}) {
  const held = await heldBooking(over);
  expect((await handOver(held.id)).response.status).toBe(200);
  return held.id;
}

/** The refund asked of Payments: a cancellation's and a settlement's have keys of their own. */
const refundOf = (id: string, kind: 'cancel' | 'settle' = 'settle') =>
  h.milestonePayments.refunds.get(`rental-refund:${kind}:${id}`);
const deposit = async (id: string) => BigInt((await mine(id)).data!.booking.deposit.amountPaise);

describe('equipment hire is off until switched on (I1)', () => {
  it('refuses a listing and shows nothing until the owner has it on', async () => {
    const res = await createMachine();
    expect(res.response.status).toBe(409);
    expect(res.error?.error.code).toBe('RENTALS_OFF');
    expect((await renter().GET('/v1/rentals/equipment')).data!.equipment).toEqual([]);
  });

  it('is on per owner: another owner stays off', async () => {
    await switchOn();
    expect((await createMachine()).response.status).toBe(201);
    const other = await createMachine({}, rival(), 'org_01M4T00000000000000000SEC2');
    expect(other.error?.error.code).toBe('RENTALS_OFF');
  });

  it('hides a machine again when the owner is switched off, and finishes what was booked', async () => {
    const { id } = await heldBooking();
    await setting('rentals.hire.enabled', false, `party:${ORG_B}`);
    expect((await renter().GET('/v1/rentals/equipment')).data!.equipment).toEqual([]);
    expect((await handOver(id)).response.status).toBe(200);
  });
});

describe('machines and their calendar', () => {
  it('lists a machine only with a rate, keeps it under a version and shows it to renters', async () => {
    await switchOn();
    const made = await createMachine({ rateHourPaise: null, rateDayPaise: null });
    const id = made.data!.id;
    const list = (status: 'listed' | 'paused' | 'retired') =>
      owner().POST('/v1/orgs/{orgId}/rentals/equipment/{id}/status', {
        params: { path: { orgId: ORG_B, id } },
        body: { status },
      });
    expect((await list('listed')).error?.error.code).toBe('RENTAL_NOT_LISTABLE');

    const edit = (version: number, over: Record<string, unknown> = {}) =>
      owner().PUT('/v1/orgs/{orgId}/rentals/equipment/{id}', {
        params: { path: { orgId: ORG_B, id } },
        body: { ...machineBody(over), version } as never,
      });
    expect((await edit(1)).data!.version).toBe(2);
    expect((await edit(1)).error?.error.code).toBe('RENTAL_CHANGED');
    expect((await list('listed')).data!.status).toBe('listed');

    const browse = await renter().GET('/v1/rentals/equipment', {
      params: { query: { kind: 'excavator' } },
    });
    expect(browse.data!.equipment.map((m) => m.id)).toEqual([id]);
    const none = await renter().GET('/v1/rentals/equipment', {
      params: { query: { kind: 'crane' } },
    });
    expect(none.data!.equipment).toEqual([]);

    expect((await list('paused')).data!.status).toBe('paused');
    expect((await renter().GET('/v1/rentals/equipment')).data!.equipment).toEqual([]);
  });

  it('refuses a machine nobody can pick up or have delivered, as a refusal and not a failure', async () => {
    await switchOn();
    const res = await createMachine({ selfPickup: false, delivers: false });
    expect(res.response.status).toBeGreaterThanOrEqual(400);
    expect(res.response.status).toBeLessThan(500);
  });

  it('refuses a kind the business does not offer', async () => {
    await switchOn();
    const res = await createMachine({ kind: 'submarine' });
    expect(res.error?.error.code).toBe('RENTAL_KIND_UNKNOWN');
  });

  it('keeps another owner’s machine absent', async () => {
    const id = await listedMachine();
    const res = await rival().PUT('/v1/orgs/{orgId}/rentals/equipment/{id}', {
      params: { path: { orgId: 'org_01M4T00000000000000000SEC2', id } },
      body: { ...machineBody(), version: 1 } as never,
    });
    expect(res.response.status).toBe(404);
  });

  it('shows free units by period, never who took them (I8)', async () => {
    const machine = await listedMachine({ units: 2 });
    const id = await booked(machine, { quantity: 2 });
    expect((await confirm(id)).response.status).toBe(200);
    const res = await renter().GET('/v1/rentals/equipment/{id}/availability', {
      params: {
        path: { id: machine },
        query: { from: hoursFromNow(0), to: hoursFromNow(24 * 5) },
      },
    });
    const free = res.data!.segments.map((s) => s.free);
    expect(free).toEqual([2, 0, 2]);
    expect(JSON.stringify(res.data)).not.toContain(RENTER_USER);
  });

  it('takes units out of hire for the owner’s block, and refuses one over a booking', async () => {
    const machine = await listedMachine();
    const block = (startH: number, endH: number) =>
      owner().POST('/v1/orgs/{orgId}/rentals/equipment/{id}/blocks', {
        params: { path: { orgId: ORG_B, id: machine } },
        body: {
          startsAt: hoursFromNow(startH),
          endsAt: hoursFromNow(endH),
          units: 1,
          reason: 'Service due',
        },
      });
    const made = await block(100, 148);
    expect(made.response.status).toBe(201);
    expect(
      (
        await request(machine, {
          startsAt: hoursFromNow(110),
          endsAt: hoursFromNow(120),
          unit: 'hour',
        })
      ).error?.error.code,
    ).toBe('RENTAL_UNITS_TAKEN');

    const removed = await owner().DELETE(
      '/v1/orgs/{orgId}/rentals/equipment/{id}/blocks/{blockId}',
      {
        params: { path: { orgId: ORG_B, id: machine, blockId: made.data!.id } },
      },
    );
    expect(removed.response.status).toBe(200);
    expect(
      (
        await request(machine, {
          startsAt: hoursFromNow(110),
          endsAt: hoursFromNow(120),
          unit: 'hour',
        })
      ).response.status,
    ).toBe(201);
    const later = await booked(machine, { startsAt: hoursFromNow(200), endsAt: hoursFromNow(224) });
    // A request holds nothing, so a block may take its dates; the block then holds them.
    expect((await block(210, 215)).response.status).toBe(201);
    expect((await confirm(later)).error?.error.code).toBe('RENTAL_UNITS_TAKEN');
    const held = await booked(machine, { startsAt: hoursFromNow(400), endsAt: hoursFromNow(424) });
    expect((await confirm(held)).response.status).toBe(200);
    expect((await block(410, 415)).error?.error.code).toBe('RENTAL_UNITS_TAKEN');
  });
});

describe('quotes and requests (I3)', () => {
  it('prices a hire on the server and freezes it on the booking', async () => {
    const machine = await listedMachine();
    const quote = await renter().POST('/v1/rentals/equipment/{id}/quote', {
      params: { path: { id: machine } },
      body: asked({ withOperator: true }) as never,
    });
    expect(quote.data).toMatchObject({
      unitCount: 2,
      rentPaise: '2000000',
      operatorPaise: '400000',
      depositPaise: '400000',
    });
    const id = await booked(machine, { withOperator: true });
    const got = (await mine(id)).data!.booking;
    expect(got.status).toBe('requested');
    expect(got.quote.totalPaise).toBe('2400000');
    expect(got.deposit.amountPaise).toBe('400000');
  });

  it('refuses what cannot be priced or handed over', async () => {
    const machine = await listedMachine({
      delivers: false,
      operatorAvailable: false,
      operatorRateDayPaise: null,
      rateMonthPaise: null,
    });
    const code = async (over: Record<string, unknown>) =>
      (await request(machine, over)).error?.error.code;
    expect(await code({ unit: 'month' })).toBe('RENTAL_UNIT_NOT_OFFERED');
    expect(await code({ withOperator: true })).toBe('RENTAL_OPERATOR_UNAVAILABLE');
    expect(await code({ handoverMode: 'delivery', siteAddress: '12 Hosur Road' })).toBe(
      'RENTAL_HANDOVER_UNAVAILABLE',
    );
    expect(await code({ startsAt: hoursFromNow(1) })).toBe('RENTAL_NOTICE_TOO_SHORT');
    expect(await code({ endsAt: hoursFromNow(24) })).toBe('RENTAL_PERIOD_INVALID');
    expect(await code({ quantity: 2 })).toBe('RENTAL_QUANTITY_INVALID');
  });

  it('asks where a delivery goes', async () => {
    const machine = await listedMachine();
    expect((await request(machine, { handoverMode: 'delivery' })).error?.error.code).toBe(
      'RENTAL_SITE_REQUIRED',
    );
    expect(
      (
        await request(machine, {
          handoverMode: 'delivery',
          siteAddress: '12 Hosur Road, Bengaluru',
        })
      ).response.status,
    ).toBe(201);
  });

  it('answers a retried request with the first booking', async () => {
    const machine = await listedMachine({ units: 3 });
    const key = randomUUID();
    const send = () =>
      renter().POST('/v1/rentals/equipment/{id}/bookings', {
        params: { path: { id: machine }, header: { 'idempotency-key': key } },
        body: asked() as never,
      });
    const first = await send();
    const second = await send();
    expect(second.data!.id).toBe(first.data!.id);
    expect((await renter().GET('/v1/rentals/bookings')).data!.bookings).toHaveLength(1);
  });

  it('limits the open requests one renter keeps on a machine, and a rate to what can be held', async () => {
    const machine = await listedMachine({ units: 5 });
    for (let i = 0; i < 3; i += 1) await booked(machine);
    const fourth = await request(machine);
    expect(fourth.response.status).toBe(409);
    expect(fourth.error?.error.code).toBe('RENTAL_TOO_MANY_OPEN');
    expect((await request(machine, {}, stranger())).response.status).toBe(201);

    const huge = await createMachine({ rateDayPaise: '100000000001' });
    expect(huge.response.status).not.toBe(201);
  });

  it('holds the limit when one renter sends their requests at once', async () => {
    const machine = await listedMachine({ units: 8 });
    const results = await Promise.all(Array.from({ length: 6 }, () => request(machine)));
    const codes = results.map((r) => r.response.status).sort();
    expect(codes).toEqual([201, 201, 201, 409, 409, 409]);
    expect((await renter().GET('/v1/rentals/bookings')).data!.bookings).toHaveLength(3);
  });

  it('keeps an owner from hiring their own machine (I8)', async () => {
    const machine = await listedMachine();
    const res = await request(machine, {}, owner());
    expect(res.error?.error.code).toBe('RENTAL_OWN_EQUIPMENT');
  });

  it('confirms at once for an owner who set auto-confirm', async () => {
    await setting('rentals.bookings.auto_confirm', true, `party:${ORG_B}`);
    const machine = await listedMachine();
    const res = await request(machine);
    expect(res.data!.status).toBe('awaiting_deposit');
  });
});

describe('the owner confirms under the machine’s lock (I2)', () => {
  it('holds the units for a booking waiting for its deposit and frees them when it lapses', async () => {
    const machine = await listedMachine();
    const first = await booked(machine);
    expect((await confirm(first)).data!.status).toBe('awaiting_deposit');
    expect((await request(machine, {}, stranger())).error?.error.code).toBe('RENTAL_UNITS_TAKEN');

    h.clock.advance(25 * HOUR);
    expect(
      (await request(machine, { startsAt: hoursFromNow(24), endsAt: hoursFromNow(72) }, stranger()))
        .response.status,
    ).toBe(201);
    expect((await mine(first)).data!.booking.status).toBe('expired');
    expect(h.milestonePayments.intents.get(`rental-deposit:${first}`)?.status).toBe('expired');
  });

  it('refuses the second confirmation when the first took the units', async () => {
    const machine = await listedMachine();
    // Neither request holds the machine: only a confirmation does.
    const first = await booked(machine);
    const second = (await request(machine, {}, stranger())).data!.id;
    expect((await confirm(first)).response.status).toBe(200);
    const refused = await confirm(second);
    expect(refused.response.status).toBe(409);
    expect(refused.error?.error.code).toBe('RENTAL_UNITS_TAKEN');
    expect(
      (await stranger().GET('/v1/rentals/bookings/{id}', { params: { path: { id: second } } }))
        .data!.booking.status,
    ).toBe('requested');
  });

  it('declines with a reason and then holds nothing', async () => {
    const machine = await listedMachine();
    const id = await booked(machine);
    const res = await owner().POST('/v1/orgs/{orgId}/rentals/bookings/{id}/decline', {
      params: { path: { orgId: ORG_B, id } },
      body: { reason: 'Machine is on another site' },
    });
    expect(res.data!.status).toBe('declined');
    expect((await confirm(id)).response.status).toBe(409);
    expect(await request(machine, {}, stranger())).toMatchObject({ response: { status: 201 } });
  });

  it('opens the deposit at Payments once, and finds it paid when read (I4, I5)', async () => {
    const machine = await listedMachine();
    const id = await booked(machine);
    const confirmed = await confirm(id);
    expect(confirmed.data!.deposit.dueAt).not.toBeNull();
    await confirm(id);
    expect(
      [...h.milestonePayments.intents.keys()].filter((k) => k === `rental-deposit:${id}`),
    ).toHaveLength(1);
    const unpaid = (await mine(id)).data!;
    expect(unpaid.booking.status).toBe('awaiting_deposit');
    expect(unpaid.booking.deposit.checkout).not.toBeNull();
    pay(id);
    const paid = (await mine(id)).data!.booking;
    expect(paid.status).toBe('confirmed');
    expect(paid.deposit.paidAt).not.toBeNull();
  });

  it('confirms at once when no deposit is due', async () => {
    await setting('rentals.deposits.percent_bps', 0);
    const machine = await listedMachine();
    const id = await booked(machine);
    expect((await confirm(id)).data!.status).toBe('confirmed');
  });
});

describe('cancelling', () => {
  it('refunds a held deposit in full, once (I5)', async () => {
    const { id } = await heldBooking();
    const held = await deposit(id);
    const res = await renter().POST('/v1/rentals/bookings/{id}/cancel', {
      params: { path: { id } },
      body: { reason: 'The job was put off' },
    });
    expect(res.data!.status).toBe('cancelled');
    expect(res.data!.deposit.refundedPaise).toBe(held.toString());
    expect(refundOf(id, 'cancel')?.amountPaise).toBe(held);
    expect(refundOf(id, 'settle')).toBeUndefined();
    const again = await renter().POST('/v1/rentals/bookings/{id}/cancel', {
      params: { path: { id } },
      body: { reason: 'Again' },
    });
    expect(again.error?.error.code).toBe('INVALID_TRANSITION');
    expect(h.milestonePayments.refunds.size).toBe(1);
  });

  it('lets the owner cancel too, and gives an unpaid intent up', async () => {
    const machine = await listedMachine();
    const id = await booked(machine);
    await confirm(id);
    const res = await owner().POST('/v1/orgs/{orgId}/rentals/bookings/{id}/cancel', {
      params: { path: { orgId: ORG_B, id } },
      body: { reason: 'Breakdown' },
    });
    expect(res.data).toMatchObject({ status: 'cancelled', cancelledBy: 'owner' });
    expect(h.milestonePayments.intents.get(`rental-deposit:${id}`)?.status).toBe('expired');
    expect(h.milestonePayments.refunds.size).toBe(0);
  });

  it('finds a deposit paid at the moment of cancelling and refunds it', async () => {
    const machine = await listedMachine();
    const id = await booked(machine);
    await confirm(id);
    pay(id);
    const res = await renter().POST('/v1/rentals/bookings/{id}/cancel', {
      params: { path: { id } },
      body: { reason: 'Changed my mind' },
    });
    expect(res.data!.status).toBe('cancelled');
    expect(refundOf(id, 'cancel')?.amountPaise).toBe(BigInt(res.data!.deposit.amountPaise));
  });

  it('does not cancel a machine that is out', async () => {
    const id = await onHire();
    const res = await renter().POST('/v1/rentals/bookings/{id}/cancel', {
      params: { path: { id } },
      body: { reason: 'Too late' },
    });
    expect(res.error?.error.code).toBe('INVALID_TRANSITION');
    // A step that is refused moves no money.
    expect(h.milestonePayments.refunds.size).toBe(0);
  });

  it('applies the step before the refund, so a refund that fails undoes it and a retry sends it once', async () => {
    const { id } = await heldBooking();
    const cancel = () =>
      renter().POST('/v1/rentals/bookings/{id}/cancel', {
        params: { path: { id } },
        body: { reason: 'The job was put off' },
      });
    h.milestonePayments.down = true;
    expect((await cancel()).response.status).toBe(503);
    h.milestonePayments.down = false;
    expect((await mine(id)).data!.booking.status).toBe('confirmed');
    expect(h.milestonePayments.refunds.size).toBe(0);
    expect((await cancel()).data!.status).toBe('cancelled');
    expect(h.milestonePayments.refunds.size).toBe(1);
  });

  it('refunds a settlement under its own key, apart from a cancellation’s', async () => {
    const id = await onHire();
    await giveBack(id);
    expect(refundOf(id, 'settle')).toBeDefined();
    expect(refundOf(id, 'cancel')).toBeUndefined();
  });
});

describe('a deposit Payments gave up (I2)', () => {
  it('frees the units when the intent expired before the booking’s own time', async () => {
    const machine = await listedMachine();
    const id = await booked(machine);
    await confirm(id);
    h.milestonePayments.intents.get(`rental-deposit:${id}`)!.status = 'expired';
    expect((await mine(id)).data!.booking.status).toBe('expired');
    expect((await request(machine, {}, stranger())).response.status).toBe(201);
  });

  it('never makes a deposit due after the intent itself ends', async () => {
    const machine = await listedMachine();
    const id = await booked(machine);
    const original = h.milestonePayments.createIntent;
    h.milestonePayments.createIntent = async (input, key) => ({
      ...(await original.call(h.milestonePayments, input, key)),
      expiresAt: new Date(h.clock.now().getTime() + 30 * 60_000),
    });
    try {
      const res = await confirm(id);
      expect(new Date(res.data!.deposit.dueAt!).getTime() - h.clock.now().getTime()).toBe(
        30 * 60_000,
      );
    } finally {
      h.milestonePayments.createIntent = original;
    }
  });
});

describe('a machine kept past its planned end (I2)', () => {
  it('holds its units for a later booking until it is back', async () => {
    const id = await onHire();
    h.clock.advance(100 * HOUR);
    const machine = (await mine(id)).data!.booking.equipmentId;
    const later = await request(
      machine,
      { startsAt: hoursFromNow(10), endsAt: hoursFromNow(34) },
      stranger(),
    );
    expect(later.error?.error.code).toBe('RENTAL_UNITS_TAKEN');
    await giveBack(id);
    expect(
      (await request(machine, { startsAt: hoursFromNow(10), endsAt: hoursFromNow(34) }, stranger()))
        .response.status,
    ).toBe(201);
  });
});

describe('a deposit paid after its time (I2, I4)', () => {
  it('expires the booking and refunds the deposit when the units were booked meanwhile', async () => {
    const machine = await listedMachine();
    const period = { startsAt: hoursFromNow(48), endsAt: hoursFromNow(96) };
    const late = await booked(machine, period);
    expect((await confirm(late)).data!.status).toBe('awaiting_deposit');
    const lateDeposit = await deposit(late);

    // The time to pay runs out; another renter takes the same units and pays.
    h.clock.advance(25 * HOUR);
    const other = await request(machine, period, stranger());
    expect(other.response.status, JSON.stringify(other.error)).toBe(201);
    expect((await confirm(other.data!.id)).data!.status).toBe('awaiting_deposit');

    // The first renter's payment lands after all.
    pay(late);
    const first = (await mine(late)).data!.booking;
    expect(first.status).toBe('expired');
    expect(first.deposit.refundedPaise).toBe(lateDeposit.toString());
    expect(refundOf(late, 'cancel')?.amountPaise).toBe(lateDeposit);

    const second = await owner().GET('/v1/orgs/{orgId}/rentals/bookings/{id}', {
      params: { path: { orgId: ORG_B, id: other.data!.id } },
    });
    expect(second.data!.booking.status).toBe('awaiting_deposit');
  });

  it('confirms a late payment when the units are still free', async () => {
    const machine = await listedMachine();
    const id = await booked(machine, { startsAt: hoursFromNow(48), endsAt: hoursFromNow(96) });
    await confirm(id);
    h.clock.advance(25 * HOUR);
    pay(id);
    expect((await mine(id)).data!.booking.status).toBe('confirmed');
    expect(h.milestonePayments.refunds.size).toBe(0);
  });
});

describe('handover and return (I7)', () => {
  it('needs the business’s photos, the person’s own, each used once', async () => {
    const { id } = await heldBooking();
    expect((await handOver(id, [])).error?.error.code).toBe('RENTAL_PROOF_REQUIRED');
    const theirs = await photo(RENTER_USER);
    expect((await handOver(id, [theirs])).error?.error.code).toBe('RENTAL_PROOF_INVALID');

    const mineOwn = await photo(OWNER_USER);
    const out = await handOver(id, [mineOwn]);
    expect(out.data!.status).toBe('on_hire');
    expect((await giveBack(id, { photoMediaIds: [mineOwn] })).error?.error.code).toBe(
      'RENTAL_PROOF_REUSED',
    );
    expect((await mine(id)).data!.booking.status).toBe('on_hire');
  });

  it('lowers the photos asked for per owner', async () => {
    await setting('rentals.handover.proof_photos_min', 0, `party:${ORG_B}`);
    const { id } = await heldBooking();
    expect((await handOver(id, [])).response.status).toBe(200);
  });

  it('records the handover once and shows it to the renter', async () => {
    const { id } = await heldBooking();
    expect((await handOver(id)).response.status).toBe(200);
    expect((await handOver(id)).error?.error.code).toBe('INVALID_TRANSITION');
    const detail = (await mine(id)).data!;
    expect(detail.records).toHaveLength(1);
    expect(detail.records[0]).toMatchObject({
      kind: 'handover',
      hoursRun: 1200,
      condition: 'good',
    });
  });

  it('does not hand over a machine whose deposit is not held', async () => {
    const machine = await listedMachine();
    const id = await booked(machine);
    await confirm(id);
    expect((await handOver(id)).error?.error.code).toBe('INVALID_TRANSITION');
  });

  it('settles a return with no claim by refunding the whole deposit', async () => {
    const id = await onHire();
    const held = await deposit(id);
    const res = await giveBack(id);
    expect(res.data!.status).toBe('settled');
    expect(res.data!.deposit).toMatchObject({
      refundedPaise: held.toString(),
      retainedPaise: '0',
    });
    expect(refundOf(id, 'settle')?.amountPaise).toBe(held);
  });
});

describe('a damage claim (I9)', () => {
  it('is limited to the deposit', async () => {
    const id = await onHire();
    const held = await deposit(id);
    const res = await giveBack(id, {
      claimPaise: (held + 1n).toString(),
      claimNote: 'Bucket bent',
    });
    expect(res.error?.error.code).toBe('RENTAL_CLAIM_INVALID');
    expect((await mine(id)).data!.booking.status).toBe('on_hire');
  });

  it('settles with the claim kept once the renter accepts it', async () => {
    const id = await onHire();
    const held = await deposit(id);
    const claim = 150_000n;
    const back = await giveBack(id, {
      claimPaise: claim.toString(),
      claimNote: 'Bucket tooth broken',
    });
    expect(back.data!.status).toBe('returned');
    expect(h.milestonePayments.refunds.size).toBe(0);

    const accepted = await renter().POST('/v1/rentals/bookings/{id}/accept-claim', {
      params: { path: { id } },
    });
    expect(accepted.data!.status).toBe('settled');
    expect(accepted.data!.deposit).toMatchObject({
      refundedPaise: (held - claim).toString(),
      retainedPaise: claim.toString(),
    });
    expect(refundOf(id, 'settle')?.amountPaise).toBe(held - claim);
  });

  it('lets the owner settle only after the renter’s window', async () => {
    const id = await onHire();
    await giveBack(id, { claimPaise: '100000', claimNote: 'Scratched' });
    const settle = () =>
      owner().POST('/v1/orgs/{orgId}/rentals/bookings/{id}/settle', {
        params: { path: { orgId: ORG_B, id } },
      });
    expect((await settle()).error?.error.code).toBe('RENTAL_WINDOW_OPEN');
    h.clock.advance(73 * HOUR);
    const done = await settle();
    expect(done.data!.status).toBe('settled');
    expect(done.data!.deposit.retainedPaise).toBe('100000');
    const late = await renter().POST('/v1/rentals/bookings/{id}/dispute', {
      params: { path: { id } },
      body: { reason: 'Too late to say so' },
    });
    expect(late.response.status).toBe(409);
  });

  it('goes to Ops when disputed, who decide an amount within the deposit', async () => {
    const id = await onHire();
    const held = await deposit(id);
    await giveBack(id, { claimPaise: '300000', claimNote: 'Hydraulic hose cut' });
    const disputed = await renter().POST('/v1/rentals/bookings/{id}/dispute', {
      params: { path: { id } },
      body: { reason: 'The hose was already worn' },
    });
    expect(disputed.data!.status).toBe('disputed');

    const queue = await ops().GET('/admin/rentals/disputes');
    expect(queue.data!.disputes).toHaveLength(1);
    const dispute = queue.data!.disputes[0]!;
    const decide = (client: ReturnType<typeof ops>, body: Record<string, unknown>) =>
      client.POST('/admin/rentals/disputes/{id}/decide', {
        params: { path: { id: dispute.id } },
        body: body as never,
      });
    expect(
      (await decide(h.client('staff-commerce-manager'), { outcome: 'renter' })).response.status,
    ).toBe(403);
    expect((await decide(ops(), { outcome: 'split' })).error?.error.code).toBe(
      'RENTAL_AMOUNT_INVALID',
    );
    expect(
      (await decide(ops(), { outcome: 'split', splitPaise: (held + 1n).toString() })).error?.error
        .code,
    ).toBe('RENTAL_AMOUNT_INVALID');

    const done = await decide(ops(), { outcome: 'split', splitPaise: '100000', note: 'Half wear' });
    expect(done.data!.status).toBe('settled');
    expect(done.data!.deposit).toMatchObject({
      refundedPaise: (held - 100_000n).toString(),
      retainedPaise: '100000',
    });
    expect(refundOf(id, 'settle')?.amountPaise).toBe(held - 100_000n);
    expect((await decide(ops(), { outcome: 'owner' })).response.status).toBe(404);
    expect((await ops().GET('/admin/rentals/disputes')).data!.disputes).toEqual([]);
  });

  it('refunds the whole deposit when Ops side with the renter', async () => {
    const id = await onHire();
    const held = await deposit(id);
    await giveBack(id, { claimPaise: '300000' });
    await renter().POST('/v1/rentals/bookings/{id}/dispute', {
      params: { path: { id } },
      body: { reason: 'Not damage I caused' },
    });
    const dispute = (await ops().GET('/admin/rentals/disputes')).data!.disputes[0]!;
    const done = await ops().POST('/admin/rentals/disputes/{id}/decide', {
      params: { path: { id: dispute.id } },
      body: { outcome: 'renter' },
    });
    expect(done.data!.deposit.retainedPaise).toBe('0');
    expect(refundOf(id, 'settle')?.amountPaise).toBe(held);
  });
});

describe('who sees what (I8)', () => {
  it('shows a booking to its renter and its owner and to no one else', async () => {
    const machine = await listedMachine();
    const id = await booked(machine, {
      handoverMode: 'delivery',
      siteAddress: '12 Hosur Road, Bengaluru',
    });
    expect(
      (await stranger().GET('/v1/rentals/bookings/{id}', { params: { path: { id } } })).response
        .status,
    ).toBe(404);
    const seen = await owner().GET('/v1/orgs/{orgId}/rentals/bookings/{id}', {
      params: { path: { orgId: ORG_B, id } },
    });
    expect(seen.data!.booking.siteAddress).toBe('12 Hosur Road, Bengaluru');
    const other = await rival().GET('/v1/orgs/{orgId}/rentals/bookings/{id}', {
      params: { path: { orgId: 'org_01M4T00000000000000000SEC2', id } },
    });
    expect(other.response.status).toBe(404);
    expect((await stranger().GET('/v1/rentals/bookings')).data!.bookings).toEqual([]);
    expect((await ops().GET('/admin/rentals/bookings')).data!.bookings.map((b) => b.id)).toEqual([
      id,
    ]);
    expect(
      (
        await stranger().POST('/v1/rentals/bookings/{id}/cancel', {
          params: { path: { id } },
          body: { reason: 'Not mine' },
        })
      ).response.status,
    ).toBe(404);
  });

  it('keeps the owner’s routes to those holding the permission, in their own organisation', async () => {
    const asMember = await h.client('seller-member').GET('/v1/orgs/{orgId}/rentals/equipment', {
      params: { path: { orgId: ORG_B } },
    });
    expect(asMember.response.status).toBe(403);
    const elsewhere = await rival().GET('/v1/orgs/{orgId}/rentals/equipment', {
      params: { path: { orgId: ORG_B } },
    });
    expect(elsewhere.response.status).toBe(403);
    expect((await h.client('rental-owner').GET('/admin/rentals/bookings')).response.status).toBe(
      403,
    );
  });

  it('writes an audit row for each step without the renter’s words', async () => {
    const machine = await listedMachine();
    const id = await booked(machine, {
      note: 'Please bring the long arm',
      handoverMode: 'delivery',
      siteAddress: '12 Hosur Road',
    });
    const rows = await h.service.db.execute(
      sql`select action, after::text as after from audit_log where aggregate_id = ${id} order by created_at`,
    );
    const text = JSON.stringify(rows.rows);
    expect(text).toContain('rentals.booking.requested');
    expect(text).not.toContain('long arm');
    expect(text).not.toContain('Hosur');
  });
});

describe('a renter’s data rights (data-rights.md §6)', () => {
  const part = () => rentalsPersonalData({ db: h.service.db, clock: h.clock });
  const erase = (userId: string) =>
    part().erase(userId, { requestId: 'dsr_test', at: h.clock.now() });
  const bookingRow = async (id: string) =>
    (await h.service.db.select().from(rentalBookings).where(eq(rentalBookings.id, id)))[0]!;

  it('exports the renter’s bookings, blocks erasure while one is open, then clears their words and keeps the hire', async () => {
    const id = await onHire({
      handoverMode: 'delivery',
      siteAddress: '12 MG Road, Bengaluru 560001',
      note: 'Call the watchman at the gate',
    });
    // The handover recorded who carried it: the vehicle's last four are the renter's.
    const [handover] = await h.service.db
      .select()
      .from(rentalRecords)
      .where(eq(rentalRecords.bookingId, id));
    await h.service.db
      .update(rentalRecords)
      .set({ vehicleLast4: 'AB12' })
      .where(eq(rentalRecords.id, handover!.id));
    expect(part().name).toBe('core-api.rentals');

    const exported = await part().export(RENTER_USER);
    expect(exported['bookings']).toEqual([
      expect.objectContaining({
        id,
        siteAddress: '12 MG Road, Bengaluru 560001',
        note: 'Call the watchman at the gate',
        depositPaise: expect.any(String),
      }),
    ]);
    expect(exported['records']).toEqual([
      expect.objectContaining({ bookingId: id, kind: 'handover', vehicleLast4: 'AB12' }),
    ]);
    expect(await part().export('usr_nobody')).toEqual({ bookings: [], records: [], disputes: [] });

    // Out on hire: erasure waits until it is settled.
    expect(await part().blockers(RENTER_USER)).toEqual([
      expect.objectContaining({ kind: 'rental_booking', ref: id }),
    ]);
    await giveBack(id, { claimPaise: '300000', claimNote: 'Hose cut' });
    await renter().POST('/v1/rentals/bookings/{id}/dispute', {
      params: { path: { id } },
      body: { reason: 'The hose was worn when it came' },
    });
    expect((await part().export(RENTER_USER))['disputes']).toEqual([
      expect.objectContaining({ bookingId: id, reason: 'The hose was worn when it came' }),
    ]);
    expect(await part().blockers(RENTER_USER)).toHaveLength(1);
    const dispute = (await ops().GET('/admin/rentals/disputes')).data!.disputes[0]!;
    await ops().POST('/admin/rentals/disputes/{id}/decide', {
      params: { path: { id: dispute.id } },
      body: { outcome: 'renter' },
    });
    expect(await part().blockers(RENTER_USER)).toEqual([]);

    const before = await bookingRow(id);
    const outcome = await erase(RENTER_USER);
    expect(outcome.deleted).toEqual({});
    expect(outcome.detached).toEqual({
      'rental site addresses and notes': 1,
      'rental cancel reasons': 0,
      'rental dispute reasons': 1,
      'rental vehicle numbers': 1,
    });
    // The deposit taken and refunded is the owner's record: kept 8 years.
    expect(outcome.held).toEqual([
      expect.objectContaining({ dataClass: 'rental deposits', count: 1 }),
    ]);
    const after = await bookingRow(id);
    expect(after).toMatchObject({ siteAddress: '[erased]', note: null });
    // Amounts, dates and states stay as they were.
    expect({ ...after, siteAddress: null, note: null }).toEqual({
      ...before,
      siteAddress: null,
      note: null,
    });
    const records = await h.service.db
      .select()
      .from(rentalRecords)
      .where(eq(rentalRecords.bookingId, id));
    expect(records.map((r) => r.vehicleLast4)).toEqual([null, null]);
    expect(records.every((r) => r.photoMediaIds.length === 1)).toBe(true);
    const [kept] = await h.service.db
      .select()
      .from(rentalDisputes)
      .where(eq(rentalDisputes.bookingId, id));
    expect(kept).toMatchObject({ reason: '[erased]', outcome: 'renter' });
    // The owner's photos are the owner's uploads: the renter's erasure leaves them.
    const photos = await h.service.db
      .select({ status: mediaObjects.status })
      .from(mediaObjects)
      .where(
        inArray(
          mediaObjects.id,
          records.flatMap((r) => r.photoMediaIds),
        ),
      );
    expect(photos.map((p) => p.status)).toEqual(['ready', 'ready']);
    // Run again: nothing more changes.
    expect((await erase(RENTER_USER)).detached).toEqual({
      'rental site addresses and notes': 0,
      'rental cancel reasons': 0,
      'rental dispute reasons': 0,
      'rental vehicle numbers': 0,
    });
  });

  it('clears the renter’s own cancel reason, never the owner’s words', async () => {
    const machine = await listedMachine();
    const id = await booked(machine, { note: 'Need it early' });
    const cancelled = await renter().POST('/v1/rentals/bookings/{id}/cancel', {
      params: { path: { id } },
      body: { reason: 'Plans changed at site' },
    });
    expect(cancelled.response.status, JSON.stringify(cancelled.error)).toBe(200);
    expect(await part().blockers(RENTER_USER)).toEqual([]);
    const outcome = await erase(RENTER_USER);
    expect(outcome.detached).toMatchObject({
      'rental site addresses and notes': 1,
      'rental cancel reasons': 1,
    });
    // No deposit was taken: nothing is held.
    expect(outcome.held).toEqual([]);
    expect(await bookingRow(id)).toMatchObject({ note: null, cancelReason: '[erased]' });
  });

  it('erases the photos through Media: the recorder’s uploads go with Media’s part, the record stays', async () => {
    const id = await onHire();
    const [record] = await h.service.db
      .select()
      .from(rentalRecords)
      .where(eq(rentalRecords.bookingId, id));
    // Rentals keeps nothing of the recorder but their id (pseudonymous), so it erases nothing.
    expect(await part().blockers(OWNER_USER)).toEqual([]);
    expect((await erase(OWNER_USER)).detached).toMatchObject({
      'rental site addresses and notes': 0,
    });
    await mediaPersonalData({ db: h.service.db, clock: h.clock, store: h.mediaStore }).erase(
      OWNER_USER,
      { requestId: 'dsr_test', at: h.clock.now() },
    );
    const [file] = await h.service.db
      .select({ status: mediaObjects.status })
      .from(mediaObjects)
      .where(eq(mediaObjects.id, record!.photoMediaIds[0]!));
    expect(file!.status).toBe('deleted');
    expect((await mine(id)).data!.records).toEqual([
      expect.objectContaining({ kind: 'handover', condition: 'good' }),
    ]);
  });
});

// handoff-notifications.md H1 (FG-10): each move is written to the outbox with the move, once,
// with ids, states and paise only.
describe('the moves told to the other side (FG-10 H1)', () => {
  const movesOf = async (bookingId: string) =>
    (
      await h.service.db
        .select()
        .from(outboxEvents)
        .where(eq(outboxEvents.type, 'rentals.booking.moved.v1'))
    )
      .map((e) => (e.envelope as { data: Record<string, unknown> }).data)
      .filter((d) => d['bookingId'] === bookingId);

  it('publishes the request, each decision, the claim, the dispute and the settlement', async () => {
    const machine = await listedMachine();
    const key = randomUUID();
    const ask = () =>
      renter().POST('/v1/rentals/equipment/{id}/bookings', {
        params: { path: { id: machine }, header: { 'idempotency-key': key } },
        body: asked({
          handoverMode: 'delivery',
          siteAddress: '12 Hosur Road',
          note: 'Long arm',
        }) as never,
      });
    const id = (await ask()).data!.id;
    // A retried request answers the first booking and publishes nothing more.
    expect((await ask()).data!.id).toBe(id);
    expect((await confirm(id)).response.status).toBe(200);
    pay(id);
    await mine(id);
    expect((await handOver(id)).response.status).toBe(200);
    await giveBack(id, { claimPaise: '300000', claimNote: 'Hose cut' });
    await renter().POST('/v1/rentals/bookings/{id}/dispute', {
      params: { path: { id } },
      body: { reason: 'Already worn' },
    });
    const dispute = (await ops().GET('/admin/rentals/disputes')).data!.disputes[0]!;
    await ops().POST('/admin/rentals/disputes/{id}/decide', {
      params: { path: { id: dispute.id } },
      body: { outcome: 'split', splitPaise: '100000' } as never,
    });

    const moves = await movesOf(id);
    expect(moves.map((m) => [m['from'], m['to']])).toEqual([
      [null, 'requested'],
      ['requested', 'awaiting_deposit'],
      ['awaiting_deposit', 'confirmed'],
      ['confirmed', 'on_hire'],
      ['on_hire', 'returned'],
      ['returned', 'disputed'],
      ['disputed', 'settled'],
    ]);
    expect(moves[0]).toMatchObject({ ownerOrgId: ORG_B, renterId: RENTER_USER, claimPaise: null });
    expect(moves[4]).toMatchObject({ claimPaise: '300000' });
    expect(moves[6]).toMatchObject({ retainedPaise: '100000' });
    const text = JSON.stringify(moves);
    for (const words of ['Hosur', 'Long arm', 'Hose cut', 'Already worn']) {
      expect(text).not.toContain(words);
    }
  });

  it('says who cancelled', async () => {
    const machine = await listedMachine();
    const id = await booked(machine);
    await renter().POST('/v1/rentals/bookings/{id}/cancel', {
      params: { path: { id } },
      body: { reason: 'Plans changed' } as never,
    });
    const last = (await movesOf(id)).at(-1)!;
    expect(last).toMatchObject({ from: 'requested', to: 'cancelled', cancelledBy: 'renter' });
  });
});
