// The driver's pickup code in Seller Hub (docs/design/pickup-otp.md): the code read off the form,
// what the order page offers for it in each state, and the vehicle in words; and a store pickup's
// code at the counter (trade-extras.md E4).
import { describe, expect, it } from 'vitest';
import { moment } from '../src/lib/format';
import { ERRORS } from '../src/lib/messages';
import {
  counterErrorCode,
  counterPanel,
  pickupCodeFrom,
  pickupPanel,
  VEHICLE_TEXT,
  type CounterPickup,
  type PickupCode,
} from '../src/lib/pickup-code';

const NOW = new Date('2026-10-15T05:30:00.000Z');
const EXPIRES = '2026-10-16T18:30:00.000Z';

const code = (overrides: Partial<PickupCode> = {}): PickupCode => ({
  shipmentId: `shp_${'1'.repeat(26)}`,
  required: true,
  state: 'active',
  expiresAt: EXPIRES,
  attemptsLeft: 5,
  issuesLeft: 4,
  confirmedAt: null,
  ...overrides,
});

describe("the driver's code on the form", () => {
  it('takes six digits, with spaces or a dash as the driver may read them', () => {
    expect(pickupCodeFrom('042917')).toEqual({ ok: true, value: '042917' });
    expect(pickupCodeFrom(' 042 917 ')).toEqual({ ok: true, value: '042917' });
    expect(pickupCodeFrom('042-917')).toEqual({ ok: true, value: '042917' });
  });

  it('refuses anything else before it is sent', () => {
    for (const bad of ['', '04291', '0429170', '04291a', null, undefined]) {
      expect(pickupCodeFrom(bad)).toEqual({ ok: false, error: 'pickup_code' });
    }
  });
});

describe('what the order page offers for the code', () => {
  it('offers nothing when the pickup needs no code', () => {
    expect(pickupPanel(null, NOW)).toBeNull();
    expect(pickupPanel(code({ required: false, state: 'not_required' }), NOW)).toBeNull();
  });

  it('asks for the code while it is good, with its expiry and the tries left, and no new code yet', () => {
    const panel = pickupPanel(code({ attemptsLeft: 1 }), NOW)!;
    expect(panel).toMatchObject({ tone: 'you', canEnter: true, canRenew: false });
    expect(panel.text).toContain(moment(EXPIRES));
    expect(panel.text).toContain('1 try left');
    expect(pickupPanel(code(), NOW)!.text).toContain('5 tries left');
  });

  it('offers a new code once it has expired, even if the page was loaded before', () => {
    expect(pickupPanel(code({ state: 'expired' }), NOW)).toMatchObject({
      tone: 'problem',
      canEnter: false,
      canRenew: true,
    });
    // Still `active` when core-api answered, but past its expiry now.
    expect(pickupPanel(code(), new Date(EXPIRES))).toMatchObject({
      canEnter: false,
      canRenew: true,
    });
  });

  it('offers a new code once locked, and support when none are left', () => {
    const locked = pickupPanel(code({ state: 'locked', attemptsLeft: 0 }), NOW)!;
    expect(locked).toMatchObject({ tone: 'problem', canEnter: false, canRenew: true });
    expect(locked.text).toContain('Too many wrong codes');
    const spent = pickupPanel(code({ state: 'locked', attemptsLeft: 0, issuesLeft: 0 }), NOW)!;
    expect(spent).toMatchObject({ canEnter: false, canRenew: false });
    expect(spent.text).toContain('call seller support');
    expect(pickupPanel(code({ issuesLeft: 0 }), NOW)).toMatchObject({
      canEnter: true,
      canRenew: false,
    });
  });

  it('says when the goods were handed over', () => {
    const done = pickupPanel(code({ state: 'confirmed', confirmedAt: NOW.toISOString() }), NOW)!;
    expect(done).toEqual({
      tone: 'done',
      text: `Handed over against the driver’s code on ${moment(NOW)}.`,
      canEnter: false,
      canRenew: false,
    });
  });
});

describe("a store pickup's code at the counter", () => {
  const counter = (overrides: Partial<CounterPickup> = {}): CounterPickup => ({
    state: 'active',
    attemptsLeft: 5,
    issuesLeft: 4,
    pickedUpAt: null,
    ...overrides,
  });

  it('offers nothing for a delivery, or before acceptance and after cancelling', () => {
    expect(counterPanel(null, 'dispatched')).toBeNull();
    expect(counterPanel(counter({ state: 'not_issued', attemptsLeft: 0 }), 'paid')).toBeNull();
    expect(counterPanel(counter({ state: 'not_issued' }), 'cancelled')).toBeNull();
  });

  it('asks the seller to ready it once accepted, with no code field yet', () => {
    const panel = counterPanel(counter({ state: 'not_issued', attemptsLeft: 0 }), 'confirmed')!;
    expect(panel).toMatchObject({ tone: 'you', canEnter: false });
    expect(panel.text).toContain('mark the order ready');
    // Ready, but the buyer's first code was never sent.
    expect(counterPanel(counter({ state: 'not_issued' }), 'dispatched')).toMatchObject({
      tone: 'problem',
      canEnter: false,
    });
  });

  it('takes the buyer’s code while ready, with the tries left', () => {
    const panel = counterPanel(counter({ attemptsLeft: 1 }), 'dispatched')!;
    expect(panel).toMatchObject({ tone: 'you', canEnter: true });
    expect(panel.text).toContain('1 try left');
    expect(counterPanel(counter(), 'dispatched')!.text).toContain('5 tries left');
  });

  it('refuses the field once locked: the buyer asks a new code, or support when none are left', () => {
    const locked = counterPanel(counter({ state: 'locked', attemptsLeft: 0 }), 'dispatched')!;
    expect(locked).toMatchObject({ tone: 'problem', canEnter: false });
    expect(locked.text).toContain('The buyer can get a new one');
    const spent = counterPanel(
      counter({ state: 'locked', attemptsLeft: 0, issuesLeft: 0 }),
      'dispatched',
    )!;
    expect(spent).toMatchObject({ canEnter: false });
    expect(spent.text).toContain('call seller support');
  });

  it('says when the buyer collected it', () => {
    const at = NOW.toISOString();
    expect(counterPanel(counter({ state: 'picked_up', pickedUpAt: at }), 'delivered')).toEqual({
      tone: 'done',
      text: `Collected by the buyer against their code on ${moment(at)}.`,
      canEnter: false,
    });
  });

  it('words the refusals for the buyer, not the driver, and keeps the rest as they are', () => {
    expect(counterErrorCode('pickup_code')).toBe('counter_code');
    expect(counterErrorCode('PICKUP_CODE_INVALID')).toBe('counter_code_invalid');
    expect(counterErrorCode('PICKUP_CODE_LOCKED')).toBe('counter_code_locked');
    expect(counterErrorCode('PICKUP_ALREADY_CONFIRMED')).toBe('PICKUP_ALREADY_CONFIRMED');
    for (const code of ['counter_code', 'counter_code_invalid', 'counter_code_locked']) {
      expect(ERRORS[code]).toMatch(/buyer/);
    }
    for (const code of ['PICKUP_CODE_NOT_ISSUED', 'NOT_A_PICKUP', 'PICKUP_UNAVAILABLE']) {
      expect(ERRORS[code]).toBeDefined();
    }
  });
});

describe('the vehicle the carrier sends', () => {
  it('has words for every class', () => {
    expect(VEHICLE_TEXT).toEqual({
      two_wheeler: 'A two-wheeler',
      three_wheeler: 'A three-wheeler',
      mini_truck: 'A mini truck',
      pickup_truck: 'A pickup truck',
      truck: 'A truck',
    });
  });
});
