// The buying side of goods receiving (docs/design/goods-receiving.md R3 to R9; plan TD-10):
// the receipt and inspection forms' readers, the deliveries still to receive, held goods to
// decide, who in a business receives, and core-api's refusals as the page's notices.
import { describe, expect, it } from 'vitest';
import {
  heldLines,
  inspectionFrom,
  mayInspect,
  mayReceive,
  noticeOfCode,
  receiptFrom,
  receivingNotice,
  toReceive,
  type ReceivingView,
} from '../src/lib/account/receiving';

const form = (values: Record<string, string>) => ({ get: (name: string) => values[name] ?? null });
const NOW = new Date('2026-11-13T10:00:00.000Z');

describe('the receipt form', () => {
  it('reads each line, accepting what is not damaged, rejected or held', () => {
    const read = receiptFrom(
      form({
        receivedAt: '2026-11-13T14:30',
        'line-1-counted': '58',
        'line-1-damaged': '3',
        'line-1-held': '5',
        'line-1-batch': 'SH-21',
      }),
      [1],
      NOW,
    );
    expect(read).toEqual({
      receivedAt: '2026-11-13T09:00:00.000Z',
      lines: [
        { lineNo: 1, counted: 58, accepted: 50, damaged: 3, rejected: 0, held: 5, batch: 'SH-21' },
      ],
    });
  });

  it('works out a weighbridge ticket’s net and refuses one that cannot be', () => {
    const read = receiptFrom(
      form({
        'line-1-counted': '1',
        'line-1-gross': '14250.5',
        'line-1-tare': '12250',
        'line-1-ticket': 'WB-42',
      }),
      [1],
      NOW,
    );
    expect(read!.lines[0]!.measurement).toMatchObject({ net: '2000.5', ticketRef: 'WB-42' });
    expect(
      receiptFrom(
        form({ 'line-1-gross': '100', 'line-1-tare': '200', 'line-1-ticket': 'X' }),
        [1],
        NOW,
      ),
    ).toBeNull();
    expect(receiptFrom(form({ 'line-1-gross': '100' }), [1], NOW)).toBeNull();
  });

  it('refuses figures that are not whole or that leave less than nothing accepted', () => {
    expect(receiptFrom(form({ 'line-1-counted': '2.5' }), [1], NOW)).toBeNull();
    expect(
      receiptFrom(form({ 'line-1-counted': '2', 'line-1-damaged': '3' }), [1], NOW),
    ).toBeNull();
    expect(receiptFrom(form({}), [], NOW)).toBeNull();
  });
});

describe('inspection', () => {
  it('reads a decision with what was checked', () => {
    expect(
      inspectionFrom(
        form({
          lineNo: '1',
          quantity: '3',
          decision: 'reject',
          note: 'Shade off.',
          certificateChecked: 'on',
        }),
      ),
    ).toEqual({
      lineNo: 1,
      quantity: 3,
      decision: 'reject',
      note: 'Shade off.',
      certificateChecked: true,
    });
    expect(
      inspectionFrom(form({ lineNo: '1', quantity: '0', decision: 'accept', note: 'ok ok' })),
    ).toBeNull();
    expect(
      inspectionFrom(form({ lineNo: '1', quantity: '1', decision: 'keep', note: 'ok ok' })),
    ).toBeNull();
    expect(
      inspectionFrom(form({ lineNo: '1', quantity: '1', decision: 'accept', note: 'x' })),
    ).toBeNull();
  });
});

describe('what the page offers', () => {
  const line = {
    lineNo: 1,
    variantId: 'var_1',
    description: 'Tiles',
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
  const view = (over: Partial<ReceivingView>): ReceivingView =>
    ({
      orderId: 'mto_1',
      status: 'dispatched',
      inParts: false,
      lines: [{ ...line, dispatched: 0 }],
      parts: [],
      receipts: [],
      moneyHeld: false,
      ...over,
    }) as ReceivingView;

  it('offers each part not yet received, or the whole order once it left', () => {
    const parts = [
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
      {
        id: 'odp_2',
        seq: 2,
        kind: 'shipment',
        lines: [{ lineNo: 1, quantity: 40, batch: null }],
        vehicleNumber: null,
        reason: null,
        createdAt: '',
        deliveredAt: null,
      },
    ] as ReceivingView['parts'];
    const received = [{ dispatchId: 'odp_1' }] as unknown as ReceivingView['receipts'];
    expect(toReceive(view({ inParts: true, parts, receipts: received })).map((a) => a.seq)).toEqual(
      [2],
    );
    expect(toReceive(view({}))).toEqual([]);
    expect(toReceive(view({ lines: [{ ...line, dispatched: 100 }] }))).toEqual([
      { dispatchId: null, seq: null, lines: [{ lineNo: 1, quantity: 100 }] },
    ]);
  });

  it('lists held goods still to decide on a current receipt only', () => {
    const receipt = {
      current: true,
      lines: [{ lineNo: 1, held: 4 }],
      inspections: [{ lineNo: 1, quantity: 3 }],
    } as unknown as ReceivingView['receipts'][number];
    expect(heldLines(receipt)).toEqual([{ lineNo: 1, held: 1 }]);
    expect(heldLines({ ...receipt, current: false })).toEqual([]);
  });

  it('lets owners and receivers receive, owners decide', () => {
    expect([mayReceive('owner'), mayReceive('receiver'), mayReceive('member')]).toEqual([
      true,
      true,
      false,
    ]);
    expect([mayInspect('owner'), mayInspect('receiver')]).toEqual([true, false]);
  });

  it('turns core-api’s refusals into the page’s notices', () => {
    expect(noticeOfCode('RECEIPT_EXISTS')).toBe('exists');
    expect(noticeOfCode('SPEC_MISMATCH')).toBe('mismatch');
    expect(noticeOfCode('TICKET_REUSED')).toBe('mismatch');
    expect(noticeOfCode('MEASURE_SHORT')).toBe('invalid');
    expect(noticeOfCode('PAYMENTS_UNAVAILABLE')).toBe('payments');
    expect(noticeOfCode(undefined)).toBe('failed');
    expect(receivingNotice('received')).toBe('received');
    expect(receivingNotice('nonsense')).toBeNull();
  });
});
