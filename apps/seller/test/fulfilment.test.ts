// The seller's fulfilment work (supplier-fulfilment.md F4 to F7, TD-09): the queue's groups, when
// an order's work falls due, the site's facts and an exception in the seller's words, what the
// seller may report now, and the forms' readers.
import { describe, expect, it } from 'vitest';
import { day, moment } from '../src/lib/format';
import {
  attemptFrom,
  delayFrom,
  dueText,
  exceptionLine,
  extraFrom,
  floorText,
  fulfilmentSteps,
  groupQueue,
  siteFacts,
  STEP_TEXT,
  type QueueItem,
} from '../src/lib/fulfilment';

const ULID = (c: string) => c.repeat(26);

function item(overrides: Partial<QueueItem> = {}): QueueItem {
  return {
    orderId: `mto_${ULID('1')}`,
    status: 'confirmed',
    deliveryMode: 'platform',
    steps: ['pack', 'hand_over'],
    dueAt: '2026-10-17T18:30:00.000Z',
    late: false,
    delayed: false,
    acceptBy: null,
    promisedDate: '2026-10-17',
    expectedDate: null,
    wantedBy: null,
    packedAt: null,
    lines: 2,
    amountPaise: '1180000',
    purchaseOrder: null,
    site: null,
    handling: null,
    exceptions: [],
    ...overrides,
  };
}

describe('the work queue', () => {
  it('groups orders by the work they wait for, an order to pack not yet to dispatch', () => {
    const toAccept = item({ orderId: `mto_${ULID('2')}`, status: 'paid', steps: ['accept'] });
    const toPack = item();
    const packed = item({ orderId: `mto_${ULID('3')}`, steps: ['hand_over'] });
    const owesPo = item({
      orderId: `mto_${ULID('4')}`,
      steps: ['acknowledge', 'pack', 'dispatch'],
    });
    const moving = item({ orderId: `mto_${ULID('5')}`, status: 'dispatched', steps: ['deliver'] });
    const groups = groupQueue([toAccept, toPack, packed, owesPo, moving]);
    expect(groups.map((g) => [g.key, g.items.map((i) => i.orderId.at(-1))])).toEqual([
      ['accept', ['2']],
      ['acknowledge', ['4']],
      ['pack', ['1', '4']],
      ['dispatch', ['3']],
      ['on_the_way', ['5']],
    ]);
    expect(groupQueue([])).toEqual([]);
  });

  it('has words for every step', () => {
    for (const text of Object.values(STEP_TEXT)) expect(text.length).toBeGreaterThan(3);
  });

  it('says when the work falls due, and when it is late or delayed', () => {
    const acceptBy = '2026-10-14T06:00:00.000Z';
    expect(dueText(item({ status: 'paid', steps: ['accept'], acceptBy, late: true }))).toEqual({
      text: `Accept by ${moment(acceptBy)}`,
      late: true,
    });
    expect(dueText(item())).toEqual({ text: `Promised for ${day('2026-10-17')}`, late: false });
    expect(dueText(item({ late: true }))).toEqual({
      text: `Late: promised for ${day('2026-10-17')}`,
      late: true,
    });
    expect(dueText(item({ late: true, delayed: true, expectedDate: '2026-10-19' })).text).toBe(
      `Promised for ${day('2026-10-17')}; you now expect ${day('2026-10-19')}`,
    );
    expect(dueText(item({ promisedDate: null }))).toEqual({
      text: 'No date promised',
      late: false,
    });
  });
});

describe('the site and its troubles in the seller’s words', () => {
  it('lists the site’s facts, leaving out what it did not say', () => {
    const site = {
      unloadingBy: 'supplier',
      floor: 2,
      lift: 'none',
      largestVehicle: 'three_wheeler',
      hoursFrom: '09:00',
      hoursTo: '18:00',
      instructions: 'Gate 2.',
    } as const;
    expect(siteFacts(site).map((f) => [f.key, f.value])).toEqual([
      ['unloading', 'By whoever delivers'],
      ['floor', 'Floor 2, no lift'],
      ['vehicle', 'a three-wheeler'],
      ['hours', '09:00 to 18:00'],
      ['instructions', 'Gate 2.'],
    ]);
    expect(
      siteFacts({ ...site, hoursFrom: null, hoursTo: null, instructions: null }).map((f) => f.key),
    ).toEqual(['unloading', 'floor', 'vehicle']);
    expect([floorText(0), floorText(-1), floorText(12)]).toEqual([
      'Ground floor',
      'Basement 1',
      'Floor 12',
    ]);
  });

  it('says what an exception is, what happens next, and by when someone takes it up', () => {
    const open = {
      id: `oex_${ULID('1')}`,
      kind: 'supplier_delay',
      since: '2026-10-14T06:00:00.000Z',
      nextStep: 'confirm_new_date',
      owned: false,
      respondBy: '2026-10-14T10:00:00.000Z',
    } as const;
    expect(exceptionLine(open)).toBe(
      `You reported a delay. Our team is confirming the new date with the buyer; someone takes it up by ${moment(open.respondBy)}.`,
    );
    expect(exceptionLine({ ...open, owned: true })).toBe(
      'You reported a delay. Our team is confirming the new date with the buyer.',
    );
  });
});

describe('what the seller may report', () => {
  const none = { packedAt: null };
  it('offers each step only when the order is at it, and only to owners', () => {
    expect(fulfilmentSteps({ status: 'paid', deliveryMode: 'platform' }, none, true)).toEqual({
      pack: false,
      delay: false,
      attempt: false,
      extra: false,
    });
    expect(fulfilmentSteps({ status: 'confirmed', deliveryMode: 'platform' }, none, true)).toEqual({
      pack: true,
      delay: true,
      attempt: false,
      extra: true,
    });
    expect(
      fulfilmentSteps(
        { status: 'confirmed', deliveryMode: 'platform' },
        { packedAt: '2026-10-14T06:00:00.000Z' },
        true,
      ).pack,
    ).toBe(false);
    expect(fulfilmentSteps({ status: 'dispatched', deliveryMode: 'seller' }, none, true)).toEqual({
      pack: false,
      delay: true,
      attempt: true,
      extra: true,
    });
    // The carrier reports its own attempts.
    expect(
      fulfilmentSteps({ status: 'dispatched', deliveryMode: 'platform' }, none, true).attempt,
    ).toBe(false);
    expect(
      Object.values(fulfilmentSteps({ status: 'dispatched', deliveryMode: 'seller' }, none, false)),
    ).toEqual([false, false, false, false]);
  });
});

describe('the forms', () => {
  it('reads a delay: a date after the promise, and why', () => {
    expect(
      delayFrom({ expectedDate: '2026-10-19', reason: ' The kiln batch is late. ' }, '2026-10-17'),
    ).toEqual({
      ok: true,
      value: { expectedDate: '2026-10-19', reason: 'The kiln batch is late.' },
    });
    expect(delayFrom({ expectedDate: '2026-10-17', reason: 'Late.' }, '2026-10-17')).toEqual({
      ok: false,
      error: 'delay_date',
    });
    expect(delayFrom({ expectedDate: 'soon', reason: 'Late.' }, null)).toEqual({
      ok: false,
      error: 'delay_date',
    });
    expect(delayFrom({ expectedDate: '2026-10-19', reason: 'x' }, '2026-10-17')).toEqual({
      ok: false,
      error: 'reason',
    });
  });

  it('reads a failed attempt', () => {
    expect(attemptFrom({ outcome: 'recipient_unavailable', note: 'Gate locked at 11.' })).toEqual({
      ok: true,
      value: { outcome: 'recipient_unavailable', note: 'Gate locked at 11.' },
    });
    expect(attemptFrom({ outcome: 'lost', note: 'Gate locked at 11.' })).toEqual({
      ok: false,
      error: 'form',
    });
    expect(attemptFrom({ outcome: 'delivery_failed', note: '' })).toEqual({
      ok: false,
      error: 'reason',
    });
  });

  it('reads an extra charge in rupees', () => {
    expect(
      extraFrom({ kind: 'unloading', amount: '1,500.50', reason: 'Carried by hand.' }),
    ).toEqual({
      ok: true,
      value: { kind: 'unloading', amountPaise: '150050', reason: 'Carried by hand.' },
    });
    expect(extraFrom({ kind: 'unloading', amount: '0', reason: 'Carried by hand.' })).toEqual({
      ok: false,
      error: 'extra_amount',
    });
    expect(extraFrom({ kind: 'tip', amount: '10', reason: 'Carried by hand.' })).toEqual({
      ok: false,
      error: 'form',
    });
    expect(extraFrom({ kind: 'other', amount: '10', reason: '' })).toEqual({
      ok: false,
      error: 'reason',
    });
  });
});
