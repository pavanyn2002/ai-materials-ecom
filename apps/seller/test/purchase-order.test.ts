// The buyer's purchase order in Seller Hub (docs/design/purchasing.md P17; plan TD-06): when
// the acknowledgment is offered and to whom, where it stands in words, what an amendment changed,
// and the acknowledgment's form.
import { describe, expect, it } from 'vitest';
import { ERRORS, NOTICES } from '../src/lib/messages';
import {
  acknowledgmentFrom,
  acknowledgmentText,
  changedText,
  mayAcknowledge,
} from '../src/lib/purchase-order';

const ORDER = `mto_${'1'.repeat(26)}`;
const waiting = { status: 'issued', revision: 2, awaitsAcknowledgment: true } as const;
const revision = (n: number, kind: 'issued' | 'amended' | 'cancelled', changed: string[] = []) => ({
  revision: n,
  kind,
  changed,
  createdBy: null,
  createdAt: '2026-10-13T06:30:00.000Z',
  acknowledgment: null,
});

describe('the acknowledgment (P17)', () => {
  it('is offered to an owner while the revision in force waits for it', () => {
    expect(mayAcknowledge(waiting, true)).toBe(true);
    expect(mayAcknowledge(waiting, false)).toBe(false);
    expect(mayAcknowledge({ ...waiting, awaitsAcknowledgment: false }, true)).toBe(false);
    // A cancelled purchase order still awaits one in core-api's words; none is asked for.
    expect(mayAcknowledge({ ...waiting, status: 'cancelled' }, true)).toBe(false);
  });

  it('says where it stands', () => {
    expect(acknowledgmentText(waiting)).toBe('Revision 2 waits for your acknowledgment.');
    expect(acknowledgmentText({ ...waiting, awaitsAcknowledgment: false })).toBe(
      'You acknowledged revision 2.',
    );
    expect(acknowledgmentText({ ...waiting, status: 'cancelled' })).toBe(
      'Cancelled. Nothing is delivered against it.',
    );
  });

  it('says what the buyer changed in the revision in force', () => {
    const first = revision(1, 'issued');
    expect(changedText({ revision: 1, revisions: [first] })).toBeUndefined();
    expect(
      changedText({
        revision: 2,
        revisions: [first, revision(2, 'amended', ['wantedBy', 'termsNote'])],
      }),
    ).toBe('The buyer changed the date wanted and the terms and instructions in this revision.');
    expect(changedText({ revision: 2, revisions: [first, revision(2, 'amended')] })).toBe(
      'The buyer amended it in this revision.',
    );
    expect(
      changedText({ revision: 2, revisions: [first, revision(2, 'cancelled')] }),
    ).toBeUndefined();
  });

  it('reads the form, and refuses a made-up one', () => {
    expect(acknowledgmentFrom({ orderId: ORDER, revision: '2' })).toEqual({
      ok: true,
      value: { orderId: ORDER, revision: 2 },
    });
    expect(acknowledgmentFrom({ orderId: 'x', revision: '2' })).toEqual({ ok: false });
    expect(acknowledgmentFrom({ orderId: ORDER, revision: '0' })).toEqual({ ok: false });
    expect(acknowledgmentFrom({ orderId: ORDER, revision: '1.5' })).toEqual({ ok: false });
    expect(acknowledgmentFrom({ orderId: ORDER, revision: null })).toEqual({ ok: false });
  });

  it('has words for its notice and its refusal', () => {
    expect(NOTICES.purchase_order_acknowledged).toMatch(/Acknowledged/);
    expect(ERRORS.PURCHASE_ORDER_CHANGED).toMatch(/amended/);
  });
});
