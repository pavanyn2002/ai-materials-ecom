// Branch stock transfers, pure (docs/design/branch-transfers.md; plan TD-21): the states, what
// may be sent (the same seller's open address, one state unless allowed, the product tracked at
// both, units net of checkouts' holds), a receipt's discrepancy (every unit accounted for once,
// a reason for damage or a shortfall), a cancellation's and a reversal's reason, the reversal's
// window and the destination's holds, the overdue flag and the lock order.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { transferRules } from '../src/modules/commerce';

const {
  TRANSFER,
  isOverdue,
  isRefusal,
  lockOrder,
  reasonProblem,
  receiptOf,
  reversalProblem,
  reversalUnits,
  reversibleUntil,
  sendInputProblem,
  sendProblem,
} = transferRules;

const SELLER = 'org_A';
const at = (iso: string) => new Date(`2026-11-${iso}:00.000Z`);

const offer = (over: Partial<transferRules.TransferOffer> = {}): transferRules.TransferOffer => ({
  id: 'cpi_src',
  sellerOrgId: SELLER,
  variantId: 'var_tile',
  locationId: 'slo_from',
  stockTracked: true,
  stockOnHand: 40,
  stockReserved: 0,
  ...over,
});
const place = (over: Partial<transferRules.TransferPlace> = {}): transferRules.TransferPlace => ({
  id: 'slo_from',
  sellerOrgId: SELLER,
  stateCode: 'KA',
  status: 'active',
  ...over,
});
const facts = (over: Partial<transferRules.SendFacts> = {}): transferRules.SendFacts => ({
  source: offer(),
  destination: offer({ id: 'cpi_dst', locationId: 'slo_to', stockOnHand: 5 }),
  from: place(),
  to: place({ id: 'slo_to' }),
  quantity: 10,
  interStateAllowed: false,
  ...over,
});
const code = (refusal: transferRules.Refusal | undefined) => refusal?.code;

describe('the states (B4 to B7)', () => {
  it('sends, then receives or cancels; reverses a received one once', () => {
    expect(TRANSFER.can('in_transit', 'received')).toBe(true);
    expect(TRANSFER.can('in_transit', 'cancelled')).toBe(true);
    expect(TRANSFER.can('received', 'reversed')).toBe(true);
    expect(TRANSFER.can('in_transit', 'reversed')).toBe(false);
    expect(TRANSFER.can('cancelled', 'received')).toBe(false);
    expect(TRANSFER.can('reversed', 'reversed')).toBe(false);
    expect(TRANSFER.can('received', 'cancelled')).toBe(false);
  });
});

describe('what may be sent (B1 to B4)', () => {
  it('takes whole units and a short reference and note', () => {
    expect(sendInputProblem({ quantity: 10 })).toBeUndefined();
    expect(sendInputProblem({ quantity: 10, reference: 'DC-114', note: 'Morning van' })).toBe(
      undefined,
    );
    for (const quantity of [0, -1, 1.5, Number.NaN, 10_000_001]) {
      expect(code(sendInputProblem({ quantity }))).toBe('TRANSFER_INVALID');
    }
    expect(code(sendInputProblem({ quantity: 1, reference: 'x'.repeat(61) }))).toBe(
      'TRANSFER_INVALID',
    );
    expect(code(sendInputProblem({ quantity: 1, note: 'x'.repeat(501) }))).toBe('TRANSFER_INVALID');
    // Blank words are none.
    expect(sendInputProblem({ quantity: 1, reference: '', note: '  ' })).toBeUndefined();
  });

  it('sends the same product between two open addresses of the same seller', () => {
    expect(sendProblem(facts())).toBeUndefined();
    // The source may be closed: emptying a branch is a transfer.
    expect(sendProblem(facts({ from: place({ status: 'closed' }) }))).toBeUndefined();
  });

  it('never to the same address, a closed one, or another seller’s', () => {
    expect(code(sendProblem(facts({ to: place() })))).toBe('TRANSFER_INVALID');
    expect(code(sendProblem(facts({ to: place({ id: 'slo_to', status: 'closed' }) })))).toBe(
      'LOCATION_CLOSED',
    );
    expect(code(sendProblem(facts({ to: place({ id: 'slo_to', sellerOrgId: 'org_B' }) })))).toBe(
      'NOT_FOUND',
    );
    expect(code(sendProblem(facts({ source: offer({ locationId: null }) })))).toBe(
      'TRANSFER_INVALID',
    );
  });

  it('refuses another state unless the supplier allows it (B2)', () => {
    const away = place({ id: 'slo_to', stateCode: 'TN' });
    expect(code(sendProblem(facts({ to: away })))).toBe('TRANSFER_INTER_STATE');
    expect(sendProblem(facts({ to: away, interStateAllowed: true }))).toBeUndefined();
  });

  it('needs the product listed and tracked at both addresses (B3)', () => {
    expect(code(sendProblem(facts({ destination: undefined })))).toBe(
      'TRANSFER_DESTINATION_MISSING',
    );
    expect(
      code(sendProblem(facts({ destination: offer({ id: 'cpi_x', locationId: 'slo_else' }) }))),
    ).toBe('TRANSFER_DESTINATION_MISSING');
    expect(
      code(
        sendProblem(
          facts({ destination: offer({ id: 'cpi_dst', locationId: 'slo_to', variantId: 'v2' }) }),
        ),
      ),
    ).toBe('TRANSFER_INVALID');
    expect(code(sendProblem(facts({ source: offer({ stockTracked: false }) })))).toBe(
      'STOCK_UNTRACKED',
    );
    expect(
      code(
        sendProblem(
          facts({
            destination: offer({ id: 'cpi_dst', locationId: 'slo_to', stockTracked: false }),
          }),
        ),
      ),
    ).toBe('STOCK_UNTRACKED');
  });

  it('never sends units a checkout holds (O2, T2)', () => {
    const held = offer({ stockOnHand: 40, stockReserved: 31 });
    expect(sendProblem(facts({ source: held, quantity: 9 }))).toBeUndefined();
    const refused = sendProblem(facts({ source: held, quantity: 10 }));
    expect(code(refused)).toBe('OUT_OF_STOCK');
    expect(refused?.message).toContain('Only 9 available');
  });
});

describe('a receipt (B5, T3)', () => {
  it('puts whole units in stock and counts the rest as short', () => {
    expect(receiptOf(40, { received: 40, damaged: 0 })).toEqual({
      received: 40,
      damaged: 0,
      short: 0,
      reason: null,
    });
    expect(
      receiptOf(40, { received: 38, damaged: 1, reason: ' Box cracked; one missing ' }),
    ).toEqual({ received: 38, damaged: 1, short: 1, reason: 'Box cracked; one missing' });
    expect(receiptOf(40, { received: 0, damaged: 0, reason: 'Van stolen' })).toEqual({
      received: 0,
      damaged: 0,
      short: 40,
      reason: 'Van stolen',
    });
  });

  it('needs a reason for damage or a shortfall, and never more than was sent', () => {
    expect((receiptOf(40, { received: 39, damaged: 0 }) as transferRules.Refusal).code).toBe(
      'REASON_REQUIRED',
    );
    expect((receiptOf(40, { received: 39, damaged: 1 }) as transferRules.Refusal).code).toBe(
      'REASON_REQUIRED',
    );
    expect(
      (receiptOf(40, { received: 40, damaged: 0, reason: 'ok' }) as transferRules.Refusal).code,
    ).toBe('REASON_REQUIRED');
    for (const input of [
      { received: 41, damaged: 0 },
      { received: 30, damaged: 11 },
      { received: -1, damaged: 0 },
      { received: 1.5, damaged: 0 },
    ]) {
      expect((receiptOf(40, input) as transferRules.Refusal).code).toBe('RECEIPT_INVALID');
    }
  });

  it('accounts for every unit sent exactly once, whatever is accepted (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5000 }),
        fc.integer({ min: -5, max: 6000 }),
        fc.integer({ min: -5, max: 6000 }),
        fc.boolean(),
        (sent, received, damaged, reasoned) => {
          const out = receiptOf(sent, {
            received,
            damaged,
            reason: reasoned ? 'Cracked on the van' : null,
          });
          if (isRefusal(out)) return;
          expect(out.received + out.damaged + out.short).toBe(sent);
          expect(Math.min(out.received, out.damaged, out.short)).toBeGreaterThanOrEqual(0);
          if (out.damaged + out.short > 0) expect(out.reason).not.toBeNull();
        },
      ),
    );
  });
});

describe('cancelling and reversing (B6, B7)', () => {
  const received = {
    status: 'received' as const,
    receivedAt: at('10T06:00'),
    receivedQuantity: 38,
  };
  const destination = { stockTracked: true, stockOnHand: 45, stockReserved: 0 };
  const source = { stockTracked: true };

  it('needs a reason', () => {
    expect(reasonProblem('Van broke down')).toBeUndefined();
    expect(reasonProblem('  ab ')?.code).toBe('REASON_REQUIRED');
    expect(reasonProblem(undefined)?.code).toBe('REASON_REQUIRED');
    expect(reasonProblem('x'.repeat(501))?.code).toBe('REASON_REQUIRED');
  });

  it('reverses a received transfer within its days only', () => {
    expect(reversibleUntil(received, 7)).toEqual(at('17T06:00'));
    expect(reversibleUntil(received, 0)).toBeNull();
    expect(reversibleUntil({ ...received, status: 'in_transit' }, 7)).toBeNull();
    expect(reversalProblem(received, destination, source, 7, at('17T06:00'))).toBeUndefined();
    expect(code(reversalProblem(received, destination, source, 7, at('17T06:01')))).toBe(
      'TRANSFER_REVERSE_CLOSED',
    );
    expect(code(reversalProblem(received, destination, source, 0, at('10T06:00')))).toBe(
      'TRANSFER_REVERSE_CLOSED',
    );
    for (const status of ['in_transit', 'cancelled', 'reversed'] as const) {
      expect(
        code(reversalProblem({ ...received, status }, destination, source, 7, at('11T06:00'))),
      ).toBe('TRANSFER_DONE');
    }
  });

  it('gives back what was received; damaged and missing units only when the supplier says so', () => {
    const sent = { quantity: 40, receivedQuantity: 38 };
    expect(reversalUnits(sent, false)).toEqual({ fromDestination: 38, toSource: 38 });
    expect(reversalUnits(sent, true)).toEqual({ fromDestination: 38, toSource: 40 });
    expect(reversalUnits({ quantity: 5, receivedQuantity: 0 }, false)).toEqual({
      fromDestination: 0,
      toSource: 0,
    });
  });

  it('measures a reason in characters, as the database does', () => {
    // Two emoji are four UTF-16 code units but two characters: too short.
    expect(reasonProblem('👍👍')?.code).toBe('REASON_REQUIRED');
    expect(reasonProblem('👍👍👍')).toBeUndefined();
    expect(reasonProblem('👍'.repeat(500))).toBeUndefined();
    expect(reasonProblem('👍'.repeat(501))?.code).toBe('REASON_REQUIRED');
    expect(
      (receiptOf(10, { received: 9, damaged: 1, reason: '👍👍' }) as transferRules.Refusal).code,
    ).toBe('REASON_REQUIRED');
    expect(receiptOf(10, { received: 9, damaged: 1, reason: '👍'.repeat(500) })).toMatchObject({
      damaged: 1,
    });
    expect(sendInputProblem({ quantity: 1, reference: '🚚'.repeat(60) })).toBeUndefined();
    expect(sendInputProblem({ quantity: 1, reference: '🚚'.repeat(61) })?.code).toBe(
      'TRANSFER_INVALID',
    );
  });

  it('never takes units sold or held at the destination (T2)', () => {
    const now = at('11T06:00');
    // 38 received: 46 on hand with 8 held leaves exactly 38 to take back.
    const held = { stockTracked: true, stockOnHand: 46, stockReserved: 8 };
    expect(reversalProblem(received, held, source, 7, now)).toBeUndefined();
    const sold = { stockTracked: true, stockOnHand: 40, stockReserved: 3 };
    expect(code(reversalProblem(received, sold, source, 7, now))).toBe('STOCK_BELOW_RESERVED');
    expect(
      code(reversalProblem(received, { ...destination, stockTracked: false }, source, 7, now)),
    ).toBe('STOCK_UNTRACKED');
    expect(code(reversalProblem(received, destination, { stockTracked: false }, 7, now))).toBe(
      'STOCK_UNTRACKED',
    );
  });
});

describe('the in-transit view and locks (B8, B10)', () => {
  it('flags a transfer on the way longer than the supplier’s days', () => {
    const sent = { status: 'in_transit' as const, dispatchedAt: at('10T06:00') };
    expect(isOverdue(sent, 3, at('13T06:00'))).toBe(false);
    expect(isOverdue(sent, 3, at('13T06:01'))).toBe(true);
    expect(isOverdue({ ...sent, status: 'received' }, 3, at('20T06:00'))).toBe(false);
  });

  it('locks the lower offer id first, whichever way the units go', () => {
    expect(lockOrder('cpi_B', 'cpi_A')).toEqual(['cpi_A', 'cpi_B']);
    expect(lockOrder('cpi_A', 'cpi_B')).toEqual(['cpi_A', 'cpi_B']);
  });
});
