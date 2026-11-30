// Sending in parts in Seller Hub (goods-receiving.md R1, R2; plan TD-10): the part form's
// reader, what is left to send, and when a part may be sent or the rest closed.
import { describe, expect, it } from 'vitest';
import {
  leftToSend,
  mayCloseRest,
  maySendPart,
  partFrom,
  type SellerReceiving,
} from '../src/lib/receiving';
import { ERRORS, NOTICES } from '../src/lib/messages';

const form = (values: Record<string, string>) => ({ get: (name: string) => values[name] ?? null });
const line = {
  lineNo: 1,
  variantId: 'var_1',
  description: 'Grey tile',
  unit: 'BOX',
  ordered: 100,
  notShipped: 0,
  counted: 0,
  accepted: 0,
  damaged: 0,
  rejected: 0,
  held: 0,
  short: 0,
  excess: 0,
  open: 100,
  spec: { state: 'none', approvalId: null, batch: null },
} as const;
const view = (over: Partial<SellerReceiving> = {}): SellerReceiving =>
  ({
    orderId: 'mto_1',
    status: 'confirmed',
    inParts: false,
    lines: [{ ...line, dispatched: 0 }],
    parts: [],
    receipts: [],
    moneyHeld: false,
    ...over,
  }) as SellerReceiving;

describe('a part', () => {
  it('reads each line’s whole quantity and batch, leaving out blank lines', () => {
    const read = partFrom(
      form({ 'line-1': '60', 'batch-1': 'SH-21', 'line-2': '', vehicleNumber: 'KA01AB1234' }),
      [1, 2],
    );
    expect(read).toEqual({
      ok: true,
      value: { lines: [{ lineNo: 1, quantity: 60, batch: 'SH-21' }], vehicleNumber: 'KA01AB1234' },
    });
  });

  it('refuses nothing to send, a part quantity and a bad e-way bill number', () => {
    expect(partFrom(form({}), [1])).toEqual({ ok: false, error: 'PART_INVALID' });
    expect(partFrom(form({ 'line-1': '1.5' }), [1])).toEqual({ ok: false, error: 'PART_INVALID' });
    expect(partFrom(form({ 'line-1': '1', ewayBillNumber: '123' }), [1])).toEqual({
      ok: false,
      error: 'eway_bill',
    });
  });

  it('is offered while something is left, and the rest closed only once some was sent in parts', () => {
    expect(maySendPart(view(), 'confirmed')).toBe(true);
    const sent = view({
      inParts: true,
      lines: [{ ...line, dispatched: 60 }],
      parts: [
        {
          id: 'odp_1',
          seq: 1,
          kind: 'shipment',
          lines: [{ lineNo: 1, quantity: 60, batch: null }],
          vehicleNumber: null,
          reason: null,
          createdAt: '',
          deliveredAt: null,
        },
      ],
    });
    expect(leftToSend(sent)).toEqual([{ lineNo: 1, description: 'Grey tile', left: 40 }]);
    expect(maySendPart(sent, 'dispatched')).toBe(true);
    expect(mayCloseRest(sent, 'dispatched')).toBe(true);
    // Sent whole: no parts, nothing to close.
    expect(maySendPart(view({ lines: [{ ...line, dispatched: 100 }] }), 'dispatched')).toBe(false);
    expect(mayCloseRest(view(), 'confirmed')).toBe(false);
  });

  it('has words for what core-api says', () => {
    for (const code of [
      'PART_INVALID',
      'SPEC_NOT_APPROVED',
      'DISPATCHED_IN_PARTS',
      'EWAY_BILL_REQUIRED',
    ]) {
      expect(ERRORS[code]).toBeTruthy();
    }
    expect(NOTICES.part_sent).toBeTruthy();
  });
});
