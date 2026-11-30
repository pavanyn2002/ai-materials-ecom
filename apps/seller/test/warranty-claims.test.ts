// Warranty claims on the seller's goods (warranties.md §3, §4, W4, W6, Q4): states in words, the
// deadlines and their overdue mark, the queue's groups (open first, by the answer's deadline), what
// a claim offers the seller (owners answer an open one; project orders go through Ops), the
// warranty return's own steps by delivery and state, the accept form's quantity, and the site.
import { describe, expect, it } from 'vitest';
import { ERRORS, NOTICES } from '../src/lib/messages';
import {
  CLAIM_ID,
  CLAIM_STATUS,
  claimDeadlines,
  claimSteps,
  groupClaims,
  isOverdue,
  quantityFrom,
  returnSteps,
  siteText,
  type WarrantyClaim,
  toAnswer,
  warrantyReturnText,
  type ClaimStatus,
  type WarrantyClaimSummary,
} from '../src/lib/warranty-claims';

const NOW = new Date('2026-10-23T06:00:00.000Z');
const ULID = (c: string) => c.repeat(26);
const HOUR = 3_600_000;
const at = (hours: number) => new Date(NOW.getTime() + hours * HOUR).toISOString();

function claim(overrides: Partial<WarrantyClaimSummary> = {}): WarrantyClaimSummary {
  return {
    id: `srq_${ULID('1')}`,
    warrantyId: `wty_${ULID('1')}`,
    title: 'Statuario tile 600 x 600',
    warrantyKind: 'product',
    route: 'seller',
    status: 'open',
    visitStartsAt: null,
    respondBy: at(40),
    resolveBy: at(14 * 24 - 8),
    createdAt: at(-8),
    updatedAt: at(-8),
    ...overrides,
  };
}

describe('a claim in the seller’s words', () => {
  it('names every state with a tone, and the warranty return’s too', () => {
    const states: ClaimStatus[] = [
      'open',
      'in_progress',
      'declined',
      'done',
      'resolved',
      'closed',
      'withdrawn',
    ];
    for (const s of states) expect(CLAIM_STATUS[s].label).toBeTruthy();
    expect(CLAIM_STATUS.open.tone).toBe('you');
    expect(CLAIM_STATUS.declined.label).toMatch(/review/);
    expect(warrantyReturnText('received')).toMatch(/waits for stock/);
    expect(warrantyReturnText('replacing')).toMatch(/on its way/);
    expect(warrantyReturnText('someday')).toBe('someday');
    expect(warrantyReturnText(null)).toBeNull();
  });

  it('takes only a service request id', () => {
    expect(CLAIM_ID.test(`srq_${ULID('A')}`)).toBe(true);
    expect(CLAIM_ID.test(`mto_${ULID('A')}`)).toBe(false);
    expect(CLAIM_ID.test(`srq_${ULID('I')}`)).toBe(false);
  });

  it('has words for the API’s refusals and the app’s notices', () => {
    for (const code of [
      'REQUEST_STATE',
      'QUANTITY_INVALID',
      'WARRANTY_RETURN_UNAVAILABLE',
      'WARRANTY_RETURN_OPEN',
      'REPLACEMENT_UNAVAILABLE',
      'quantity',
      'reason',
    ]) {
      expect(ERRORS[code]).toBeTruthy();
    }
    expect(ERRORS.WARRANTY_RETURN_UNAVAILABLE).toMatch(/project order/);
    expect(NOTICES.claim_accepted).toMatch(/replaced/);
    expect(NOTICES.warranty_replaced).toMatch(/payout is unchanged/);
  });
});

describe('the deadlines', () => {
  it('lists both, overdue only while they still count', () => {
    expect(claimDeadlines(claim(), NOW)).toEqual([
      { key: 'respond', label: 'Answer by', at: at(40), overdue: false },
      { key: 'resolve', label: 'Replace by', at: at(14 * 24 - 8), overdue: false },
    ]);
    const late = claim({ respondBy: at(-1) });
    expect(claimDeadlines(late, NOW)[0]!.overdue).toBe(true);
    expect(isOverdue(late, NOW)).toBe(true);
    // Answered: the answer's clock stopped; the replacement's still runs.
    const accepted = claim({ status: 'in_progress', respondBy: at(-1), resolveBy: at(2) });
    expect(isOverdue(accepted, NOW)).toBe(false);
    expect(isOverdue({ ...accepted, resolveBy: at(-1) }, NOW)).toBe(true);
    // With our team, or ended: nothing is the seller's to miss.
    for (const status of ['declined', 'resolved', 'closed', 'withdrawn'] as const) {
      expect(isOverdue(claim({ status, respondBy: at(-50), resolveBy: at(-1) }), NOW)).toBe(false);
    }
  });

  it('is overdue exactly at the deadline, and skips a missing one', () => {
    expect(isOverdue(claim({ respondBy: NOW.toISOString() }), NOW)).toBe(true);
    expect(claimDeadlines(claim({ respondBy: null, resolveBy: null }), NOW)).toEqual([]);
  });
});

describe('the queue', () => {
  it('puts claims to answer first, soonest deadline first, and the closed newest first', () => {
    const later = claim({ id: 'a', respondBy: at(30) });
    const sooner = claim({ id: 'b', respondBy: at(2) });
    const noDeadline = claim({ id: 'c', respondBy: null });
    const way = claim({ id: 'd', status: 'in_progress', resolveBy: at(100) });
    const wayFirst = claim({ id: 'e', status: 'in_progress', resolveBy: at(10) });
    const old = claim({ id: 'f', status: 'resolved', updatedAt: at(-100) });
    const recent = claim({ id: 'g', status: 'withdrawn', updatedAt: at(-1) });
    const declined = claim({ id: 'h', status: 'declined' });
    const groups = groupClaims([old, later, way, recent, noDeadline, declined, sooner, wayFirst]);
    expect(groups.map((g) => g.key)).toEqual(['answer', 'way', 'declined', 'closed']);
    expect(groups[0]!.claims.map((c) => c.id)).toEqual(['b', 'a', 'c']);
    expect(groups[1]!.claims.map((c) => c.id)).toEqual(['e', 'd']);
    expect(groups[3]!.claims.map((c) => c.id)).toEqual(['g', 'f']);
  });

  it('leaves out empty groups, and counts the claims to answer', () => {
    expect(groupClaims([])).toEqual([]);
    const claims = [claim(), claim({ status: 'in_progress' }), claim()];
    expect(groupClaims(claims).map((g) => g.label)).toEqual(['To answer', 'Replacement under way']);
    expect(toAnswer(claims)).toBe(2);
  });
});

describe('what a claim offers the seller', () => {
  it('lets an owner accept or decline an open claim on a shop order', () => {
    expect(claimSteps({ status: 'open' }, true, true)).toEqual({ accept: true, decline: true });
  });

  it('declines only on a project order: those are replaced through Ops', () => {
    expect(claimSteps({ status: 'open' }, true, false)).toEqual({ accept: false, decline: true });
  });

  it('offers nothing to a member, or once answered', () => {
    expect(claimSteps({ status: 'open' }, false, true)).toEqual({ accept: false, decline: false });
    for (const status of ['in_progress', 'declined', 'resolved'] as const) {
      expect(claimSteps({ status }, true, true)).toEqual({ accept: false, decline: false });
    }
  });
});

describe('the warranty return’s steps', () => {
  const live = (returnStatus: WarrantyClaim['returnStatus']) => ({
    status: 'in_progress' as const,
    returnStatus,
  });

  it('lets the seller who delivers itself, or at its counter, take the goods back', () => {
    for (const mode of ['seller', 'pickup'] as const) {
      for (const r of ['requested', 'picked_up'] as const) {
        expect(returnSteps(live(r), mode, true)).toEqual({
          received: true,
          replaced: false,
          ownUnit: false,
        });
      }
      expect(returnSteps(live('replacing'), mode, true).replaced).toBe(true);
    }
  });

  it('leaves the carrier’s pickup and replacement to the carrier', () => {
    for (const r of ['requested', 'picked_up', 'replacing', 'settled'] as const) {
      expect(returnSteps(live(r), 'platform', true)).toEqual({
        received: false,
        replaced: false,
        ownUnit: false,
      });
    }
  });

  it('offers the seller’s own unit when stock ran out, whatever the delivery (Q4)', () => {
    for (const mode of ['platform', 'seller', 'pickup'] as const) {
      expect(returnSteps(live('received'), mode, true)).toEqual({
        received: false,
        replaced: false,
        ownUnit: true,
      });
    }
  });

  it('offers nothing to a member, without the order, or off an accepted claim', () => {
    expect(returnSteps(live('received'), 'seller', false).ownUnit).toBe(false);
    expect(returnSteps(live('received'), null, true).ownUnit).toBe(false);
    expect(
      returnSteps({ status: 'resolved', returnStatus: 'received' }, 'seller', true).ownUnit,
    ).toBe(false);
  });
});

describe('the accept form', () => {
  it('reads empty, or the whole line, as no quantity (the whole line)', () => {
    expect(quantityFrom('', 4)).toEqual({ ok: true, value: undefined });
    expect(quantityFrom(null, 4)).toEqual({ ok: true, value: undefined });
    expect(quantityFrom(' 4 ', 4)).toEqual({ ok: true, value: undefined });
  });

  it('takes 1 up to the quantity delivered', () => {
    expect(quantityFrom('1', 4)).toEqual({ ok: true, value: 1 });
    expect(quantityFrom('3', 4)).toEqual({ ok: true, value: 3 });
  });

  it('refuses none, more than delivered, fractions and words', () => {
    for (const value of ['0', '5', '2.5', '-1', 'two', '1e2', '1234567']) {
      expect(quantityFrom(value, 4)).toEqual({ ok: false, error: 'quantity' });
    }
  });

  it('bounds an unknown line at the API’s limit', () => {
    expect(quantityFrom('100000', null)).toEqual({ ok: true, value: 100000 });
    expect(quantityFrom('100001', null)).toEqual({ ok: false, error: 'quantity' });
  });
});

describe('the site', () => {
  it('reads as one line, without parts it lacks', () => {
    expect(
      siteText({
        line1: '12 Lake View Road',
        line2: null,
        landmark: 'Near the temple',
        city: 'Bengaluru',
        pincode: '560038',
        contactName: 'Asha',
      }),
    ).toBe('12 Lake View Road, Near the temple, Bengaluru 560038');
    expect(siteText(null)).toBeNull();
  });
});
