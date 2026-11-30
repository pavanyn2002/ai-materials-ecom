// A business's site stock on the web (docs/design/site-inventory.md §6; TD-26): the links, who keeps
// stock, the keeping form read into core-api's body, the transfer and custodian forms, and the
// drafts kept on the device: read back safely, a key once, dropped when core-api took them, kept
// with the reason when refused, kept unsynced when nothing answered.
import { describe, expect, it } from 'vitest';
import {
  afterSending,
  asDraft,
  draftsKey,
  mayKeepStock,
  MAX_DRAFTS,
  parseCustodians,
  parseKeep,
  parseSiteStep,
  parseTransfer,
  parseTransferReceipt,
  readDrafts,
  siteStockHref,
  stockHref,
  unsent,
  withDraft,
  type StockDraft,
} from '../src/lib/account/site-stock';

const ORG = 'org_01M4T00000000000000000TRAD';
const SITE = 'pcx_01M4T0000000000000000S1TE1';
const LINE = 'ssb_01M4T0000000000000000BAG11';
const ISSUE = 'ssm_01M4T0000000000000000ABCD1';
const NOW = new Date('2026-10-12T05:30:00.000Z');
const form = (fields: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of [v].flat()) f.append(k, x);
  return f;
};
const draft = (key: string, over: Partial<StockDraft> = {}): StockDraft => ({
  key,
  orgId: ORG,
  contextId: SITE,
  body: {
    kind: 'issue',
    balanceId: LINE,
    quantity: 5,
    crew: 'Gang A',
    occurredAt: NOW.toISOString(),
  },
  at: NOW.toISOString(),
  refused: null,
  ...over,
});
const K1 = '0b8f3c1e-1d2a-4b3c-9d4e-5f6a7b8c9d01';
const K2 = '0b8f3c1e-1d2a-4b3c-9d4e-5f6a7b8c9d02';

describe('site stock links and roles', () => {
  it('carries the business and the site', () => {
    expect(stockHref(ORG)).toBe(`/account/purchases/stock?for=${ORG}`);
    expect(siteStockHref(ORG, SITE)).toBe(`/account/purchases/stock/${SITE}?for=${ORG}`);
    expect(mayKeepStock('owner')).toBe(true);
    expect(mayKeepStock('custodian')).toBe(true);
    expect(mayKeepStock('receiver')).toBe(false);
  });
});

describe('the keeping form (S5 to S7)', () => {
  it('reads an issue with its crew and work package', () => {
    expect(
      parseKeep(
        form({
          kind: 'issue',
          balanceId: LINE,
          quantity: '40',
          crew: ' Masons ',
          workPackage: 'Walls',
        }),
        NOW,
      ),
    ).toEqual({
      ok: true,
      value: {
        kind: 'issue',
        balanceId: LINE,
        quantity: 40,
        crew: 'Masons',
        workPackage: 'Walls',
        occurredAt: NOW.toISOString(),
      },
    });
    expect(parseKeep(form({ kind: 'issue', balanceId: LINE, quantity: '40' }), NOW)).toEqual({
      ok: false,
      error: 'stock_crew',
    });
    expect(
      parseKeep(form({ kind: 'issue', balanceId: LINE, quantity: '0', crew: 'M' }), NOW),
    ).toEqual({ ok: false, error: 'stock_quantity' });
  });

  it('reads use, a return and waste against an issue, and a count with its reason', () => {
    expect(
      parseKeep(form({ kind: 'consumption', balanceId: LINE, quantity: '3', issueId: ISSUE }), NOW),
    ).toMatchObject({
      ok: true,
      value: { issueId: ISSUE, quantity: 3 },
    });
    expect(parseKeep(form({ kind: 'crew_return', balanceId: LINE, quantity: '3' }), NOW)).toEqual({
      ok: false,
      error: 'form',
    });
    expect(parseKeep(form({ kind: 'waste', balanceId: LINE, quantity: '1' }), NOW)).toEqual({
      ok: false,
      error: 'stock_reason',
    });
    expect(
      parseKeep(form({ kind: 'waste', balanceId: LINE, quantity: '1', reason: 'other' }), NOW),
    ).toEqual({ ok: false, error: 'stock_reason' });
    expect(
      parseKeep(form({ kind: 'waste', balanceId: LINE, quantity: '1', reason: 'breakage' }), NOW),
    ).toMatchObject({ ok: true });
    expect(
      parseKeep(
        form({ kind: 'count', balanceId: LINE, counted: '0', expected: '2', note: 'Saturday' }),
        NOW,
      ),
    ).toMatchObject({
      ok: true,
      value: { counted: 0, expected: 2, note: 'Saturday' },
    });
    // A count says what the store showed when it was counted (review 2).
    expect(
      parseKeep(form({ kind: 'count', balanceId: LINE, counted: '0', note: 'Saturday' }), NOW),
    ).toEqual({ ok: false, error: 'form' });
    expect(
      parseKeep(form({ kind: 'count', balanceId: LINE, counted: '9', expected: '9' }), NOW),
    ).toEqual({
      ok: false,
      error: 'stock_reason',
    });
    expect(parseKeep(form({ kind: 'teleport', balanceId: LINE }), NOW)).toEqual({
      ok: false,
      error: 'form',
    });
    expect(
      parseKeep(form({ kind: 'issue', balanceId: 'ssb_x', quantity: '1', crew: 'M' }), NOW),
    ).toEqual({ ok: false, error: 'form' });
  });
});

describe('transfers and custodians (S10, S11)', () => {
  it('reads a transfer’s lines, its receipt and the custodians ticked', () => {
    const other = 'pcx_01M4T0000000000000000S1TE2';
    expect(
      parseTransfer(form({ toContextId: other, [`qty:${LINE}`]: '20', note: 'Slab' })),
    ).toEqual({
      ok: true,
      value: { toContextId: other, lines: [{ balanceId: LINE, quantity: 20 }], note: 'Slab' },
    });
    expect(parseTransfer(form({ toContextId: other, [`qty:${LINE}`]: '' }))).toEqual({
      ok: false,
      error: 'stock_quantity',
    });
    expect(parseTransfer(form({ toContextId: 'x' }))).toEqual({ ok: false, error: 'stock_site' });
    expect(parseTransferReceipt(form({ 'received:0': '19', note: 'One broke' }), 1)).toEqual({
      ok: true,
      value: { received: [19], note: 'One broke' },
    });
    expect(parseTransferReceipt(form({ 'received:0': '19' }), 2)).toEqual({
      ok: false,
      error: 'stock_quantity',
    });
    const id = 'usr_01M4T000000000000000CSTDN1';
    expect(parseCustodians(form({ userId: [id, id] }))).toEqual([id]);
    expect(parseCustodians(form({ userId: 'nobody' }))).toBeNull();
    expect(parseSiteStep(form({ orgId: ORG, contextId: SITE }))).toEqual({
      orgId: ORG,
      contextId: SITE,
    });
    expect(parseSiteStep(form({ orgId: ORG }))).toBeNull();
  });
});

describe('drafts kept on the device (S9)', () => {
  it('reads back only well-formed drafts, per member and business', () => {
    expect(draftsKey('usr_1', ORG)).toBe(`site.stock-drafts.usr_1.${ORG}`);
    expect(readDrafts(null)).toEqual([]);
    expect(readDrafts('not json')).toEqual([]);
    expect(readDrafts(JSON.stringify([draft(K1), { key: 'x' }, draft('nope')]))).toEqual([
      draft(K1),
    ]);
    expect(asDraft({ ...draft(K1), orgId: 'org_bad' })).toBeNull();
  });

  it('keeps a key once and the latest drafts only', () => {
    const one = withDraft([], draft(K1));
    expect(withDraft(one, draft(K1, { at: 'later' }))).toHaveLength(1);
    let many: StockDraft[] = [];
    for (let i = 0; i < MAX_DRAFTS + 5; i++) {
      many = withDraft(many, draft(`0b8f3c1e-1d2a-4b3c-9d4e-${String(i).padStart(12, '0')}`));
    }
    expect(many).toHaveLength(MAX_DRAFTS);
  });

  it('drops a draft core-api took, keeps one refused with its reason, and one unanswered as it was', () => {
    const both = [draft(K1), draft(K2)];
    expect(afterSending(both, K1, { ok: true })).toEqual([draft(K2)]);
    expect(afterSending(both, K1, { ok: false, error: 'SITE_STOCK_IN_USE' })[0]).toMatchObject({
      refused: 'SITE_STOCK_IN_USE',
    });
    expect(afterSending(both, K1, { ok: false, offline: true })).toEqual(both);
    // A busy or failing server is not a refusal: the draft stays to be sent again (review 3).
    for (const error of ['RATE_LIMITED', 'GENERIC', 'MEMBERS_UNAVAILABLE']) {
      expect(afterSending(both, K1, { ok: false, error })).toEqual(both);
    }
    expect(unsent(afterSending(both, K1, { ok: false, error: 'GENERIC' }), SITE)).toHaveLength(2);
    expect(afterSending(both, K1, { ok: false, error: 'COUNT_STALE' })[0]).toMatchObject({
      refused: 'COUNT_STALE',
    });
    const refused = afterSending(both, K2, { ok: false, error: 'ISSUE_SHORT' });
    expect(unsent(refused, SITE).map((d) => d.key)).toEqual([K1]);
    expect(unsent(refused, 'pcx_01M4T0000000000000000S1TE2')).toEqual([]);
  });
});
