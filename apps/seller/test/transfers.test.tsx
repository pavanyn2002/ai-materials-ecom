// Branch transfers in Seller Hub (docs/design/branch-transfers.md §6, plan TD-21): the forms
// read into core-api's bodies (whole units, reasons for damage or a shortfall, short words), the
// refusals said in the page's words, the page (on the way first with the overdue flag, owners'
// receive and cancel, the history with a reversal while it is open, switched off, a member's
// read-only view), and the actions sending each form's own Idempotency-Key. The session, core-api
// and the redirect are faked.
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { errorText, noticeText } from '../src/lib/messages';
import {
  isFormKey,
  reasonBody,
  receiptBody,
  receiptLine,
  reversalWords,
  sendable,
  sendBody,
  transferError,
  transferRows,
} from '../src/lib/transfers';
import type { LocationView, OfferView, TransferView, TransfersView } from '../src/lib/types';

const fake = vi.hoisted(() => ({
  post: vi.fn(),
  requireSeller: vi.fn(),
  stockTransfers: vi.fn(),
  locations: vi.fn(),
  offers: vi.fn(),
  isOwner: true,
  org: 'org_0123456789ABCDEFGHJKMNPQRS',
}));

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock('../src/lib/session', () => ({
  requireSeller: fake.requireSeller,
  requireOwner: async (next: string) => {
    if (!fake.isOwner) throw new Error(`redirect ${next}?error=owners_only`);
    return { token: 't', org: { id: fake.org }, isOwner: true };
  },
  coreApi: () => ({ POST: fake.post }),
}));
vi.mock('../src/lib/api', () => ({
  stockTransfers: fake.stockTransfers,
  locations: fake.locations,
  offers: fake.offers,
}));

const { sendTransfer, receiveTransfer, cancelTransfer, reverseTransfer } =
  await import('../src/app/(hub)/transfers/actions');
const { default: TransfersPage } = await import('../src/app/(hub)/transfers/page');

const WAREHOUSE = 'slo_0123456789ABCDEFGHJKMNPQ01';
const SHOP = 'slo_0123456789ABCDEFGHJKMNPQ02';
const CLOSED = 'slo_0123456789ABCDEFGHJKMNPQ03';
const FROM = 'cpi_0123456789ABCDEFGHJKMNPQ01';
const TO = 'cpi_0123456789ABCDEFGHJKMNPQ02';
const MOVING = 'sxf_0123456789ABCDEFGHJKMNPQ01';
const DONE = 'sxf_0123456789ABCDEFGHJKMNPQ02';
const KEY = '0b5f8a52-3c1e-4f0a-9d2b-7e6c5a4b3c2d';
const AT = '2026-11-10T06:00:00.000Z';

const place = (id: string, code: string, status: LocationView['status'] = 'active') =>
  ({ id, code, name: `${code} store`, status }) as LocationView;
const offer = (id: string, locationId: string | null, over: Partial<OfferView> = {}) =>
  ({
    id,
    variantId: 'var_tile',
    title: 'Grey floor tile',
    sku: 'TILE-1',
    locationId,
    locationCode: locationId === WAREHOUSE ? 'BLR-1' : 'BLR-2',
    stock: { tracked: true, onHand: 40, reserved: 4, available: 36 },
    ...over,
  }) as OfferView;
const transfer = (over: Partial<TransferView> = {}): TransferView => ({
  id: MOVING,
  variantId: 'var_tile',
  fromLocationId: WAREHOUSE,
  toLocationId: SHOP,
  fromOfferId: FROM,
  toOfferId: TO,
  quantity: 10,
  status: 'in_transit',
  reference: 'DC-114',
  note: null,
  dispatchedBy: 'usr_1',
  dispatchedAt: AT,
  receipt: null,
  cancelled: null,
  reversed: null,
  overdue: false,
  reversibleUntil: null,
  ...over,
});
const received = transfer({
  id: DONE,
  status: 'received',
  receipt: {
    by: 'usr_2',
    at: AT,
    reason: 'One cracked, one lost',
    received: 8,
    damaged: 1,
    short: 1,
  },
  reversibleUntil: '2026-11-17T06:00:00.000Z',
});
const view = (over: Partial<TransfersView> = {}): TransfersView => ({
  enabled: true,
  interState: false,
  overdueDays: 3,
  reverseDays: 7,
  receiverMustDiffer: false,
  reverseRestoresDiscrepancy: false,
  // Every transfer of the seller, counted by core-api: more than the list shows.
  totals: { onTheWay: 3, units: 25, overdue: 1, discrepancies: 4 },
  transfers: [transfer({ overdue: true }), received],
  ...over,
});

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  f.set('idempotencyKey', KEY);
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

async function landed(run: Promise<unknown>): Promise<string> {
  try {
    await run;
  } catch (error) {
    return (error as Error).message;
  }
  return 'no redirect';
}

const render = async (searchParams: Record<string, string> = {}) =>
  renderToStaticMarkup(
    (await TransfersPage({ searchParams: Promise.resolve(searchParams) })) as ReactElement,
  );

beforeEach(() => {
  for (const fn of [
    fake.post,
    fake.requireSeller,
    fake.stockTransfers,
    fake.locations,
    fake.offers,
  ])
    fn.mockReset();
  fake.isOwner = true;
  fake.requireSeller.mockImplementation(async () => ({
    token: 't',
    org: { id: fake.org, name: 'Kaveri', role: fake.isOwner ? 'owner' : 'member' },
    isOwner: fake.isOwner,
  }));
  fake.stockTransfers.mockResolvedValue(view());
  fake.locations.mockResolvedValue([
    place(WAREHOUSE, 'BLR-1'),
    place(SHOP, 'BLR-2'),
    place(CLOSED, 'OLD-1', 'closed'),
  ]);
  fake.offers.mockResolvedValue([offer(FROM, WAREHOUSE), offer(TO, SHOP)]);
});

describe('the forms, read', () => {
  it('reads a send into whole units, its addresses and the seller’s words', () => {
    expect(
      sendBody({ fromOfferId: FROM, toLocationId: SHOP, quantity: '1,200', reference: ' DC-1 ' }),
    ).toEqual({
      body: { fromOfferId: FROM, toLocationId: SHOP, quantity: 1200, reference: 'DC-1' },
    });
    expect(sendBody({ fromOfferId: 'x', toLocationId: SHOP, quantity: '1' })).toEqual({
      error: 'transfer_offer',
    });
    expect(sendBody({ fromOfferId: FROM, toLocationId: '', quantity: '1' })).toEqual({
      error: 'transfer_to',
    });
    for (const quantity of ['0', '', '1.5', '-2', '99999999999']) {
      expect(sendBody({ fromOfferId: FROM, toLocationId: SHOP, quantity })).toEqual({
        error: 'transfer_quantity',
      });
    }
    expect(
      sendBody({ fromOfferId: FROM, toLocationId: SHOP, quantity: '1', reference: 'x'.repeat(61) }),
    ).toEqual({ error: 'transfer_words' });
  });

  it('reads a receipt: whole and damaged, the rest missing, a reason when any are not whole', () => {
    expect(receiptBody({ received: '10', damaged: '' }, 10)).toEqual({
      body: { received: 10, damaged: 0 },
    });
    expect(receiptBody({ received: '8', damaged: '1', reason: ' Cracked ' }, 10)).toEqual({
      body: { received: 8, damaged: 1, reason: 'Cracked' },
    });
    expect(receiptBody({ received: '9', damaged: '0' }, 10)).toEqual({ error: 'receipt_reason' });
    expect(receiptBody({ received: '10', damaged: '1', reason: 'Extra' }, 10)).toEqual({
      error: 'receipt_units',
    });
    expect(receiptBody({ received: '', damaged: '0' }, 10)).toEqual({ error: 'receipt_units' });
    expect(receiptBody({ received: '9', damaged: '0', reason: 'ab' }, 10)).toEqual({
      error: 'reason',
    });
  });

  it('needs a reason to cancel or reverse, and a UUID key', () => {
    expect(reasonBody({ reason: ' Van broke down ' })).toEqual({
      body: { reason: 'Van broke down' },
    });
    expect(reasonBody({ reason: 'no' })).toEqual({ error: 'reason' });
    expect(isFormKey(KEY)).toBe(true);
    expect(isFormKey('not-a-key')).toBe(false);
  });

  it('says core-api’s refusals in this page’s words', () => {
    expect(transferError('STOCK_UNTRACKED')).toBe('transfer_untracked');
    expect(transferError('STOCK_BELOW_RESERVED')).toBe('transfer_sold');
    expect(transferError('OUT_OF_STOCK')).toBe('transfer_short');
    expect(transferError('TRANSFER_DONE')).toBe('TRANSFER_DONE');
    for (const code of [
      'transfer_untracked',
      'transfer_sold',
      'transfer_short',
      'transfer_offer',
      'transfer_to',
      'transfer_quantity',
      'transfer_words',
      'receipt_units',
      'receipt_reason',
      'TRANSFERS_OFF',
      'TRANSFER_INTER_STATE',
      'TRANSFER_DESTINATION_MISSING',
      'TRANSFER_DONE',
      'TRANSFER_REVERSE_CLOSED',
      'TRANSFER_SAME_PERSON',
      'RECEIPT_INVALID',
      'REASON_REQUIRED',
    ]) {
      expect(errorText(code)).not.toBe(errorText('UNKNOWN_CODE'));
    }
    for (const code of [
      'transfer_sent',
      'transfer_received',
      'transfer_cancelled',
      'transfer_reversed',
    ]) {
      expect(noticeText(code)).toBeTruthy();
    }
  });
});

describe('the page’s rows', () => {
  it('names each transfer’s product and addresses, and counts what is on the way', () => {
    const rows = transferRows(
      view().transfers,
      [offer(FROM, WAREHOUSE)],
      [place(WAREHOUSE, 'BLR-1')],
    );
    expect(rows[0]).toMatchObject({
      product: 'Grey floor tile',
      from: 'BLR-1 · BLR-1 store',
      to: 'An address no longer listed',
    });
    expect(transferRows([transfer()], [], [])[0]!.product).toBe('A product no longer listed');
    // A reversal says what goes back, and what stays written off unless the supplier says so.
    const row = { from: 'BLR-1 · BLR-1 store', to: 'BLR-2 · BLR-2 store' };
    expect(reversalWords(received, row, false)).toBe(
      'Takes the 8 received off BLR-2 · BLR-2 store and puts them back at BLR-1 · BLR-1 store. The 1 damaged and 1 missing stay written off.',
    );
    expect(reversalWords(received, row, true)).toBe(
      'Takes the 8 received off BLR-2 · BLR-2 store and puts all 10 sent back at BLR-1 · BLR-1 store.',
    );
    const whole = {
      ...received,
      receipt: { ...received.receipt!, received: 10, damaged: 0, short: 0 },
    };
    expect(reversalWords(whole, row, false)).toBe(
      'Takes the 10 received off BLR-2 · BLR-2 store and puts them back at BLR-1 · BLR-1 store.',
    );
    expect(receiptLine(received.receipt!)).toBe('Received 8 · damaged 1 · short 1');
    expect(receiptLine({ ...received.receipt!, damaged: 0, short: 0, received: 10 })).toBe(
      'Received 10',
    );
  });

  it('offers to send only tracked units free at one address and listed at another open one', () => {
    const places = [
      place(WAREHOUSE, 'BLR-1'),
      place(SHOP, 'BLR-2'),
      place(CLOSED, 'OLD-1', 'closed'),
    ];
    const both = [offer(FROM, WAREHOUSE), offer(TO, SHOP)];
    expect(sendable(both, places).map((o) => o.id)).toEqual([FROM, TO]);
    // Nothing free, untracked, city-wide, or listed only at a closed address: not offered.
    const none = { tracked: true, onHand: 4, reserved: 4, available: 0 };
    expect(
      sendable([offer(FROM, WAREHOUSE, { stock: none }), offer(TO, SHOP)], places).map((o) => o.id),
    ).toEqual([TO]);
    const untracked = { tracked: false, onHand: 0, reserved: 0, available: 0 };
    expect(
      sendable([offer(FROM, WAREHOUSE), offer(TO, SHOP, { stock: untracked })], places),
    ).toEqual([]);
    expect(sendable([offer(FROM, null), offer(TO, SHOP)], places).map((o) => o.id)).toEqual([]);
    expect(sendable([offer(FROM, WAREHOUSE), offer(TO, CLOSED)], places).map((o) => o.id)).toEqual([
      TO,
    ]);
  });
});

describe('the page', () => {
  it('shows what is on the way first, overdue flagged, with an owner’s receive and cancel', async () => {
    const html = await render({ notice: 'transfer_sent' });
    expect(html).toContain(noticeText('transfer_sent'));
    expect(html.indexOf('On the way</caption>')).toBeLessThan(html.indexOf('History</caption>'));
    expect(html).toContain('Overdue');
    expect(html).toContain('Reference: DC-114');
    expect(html).toContain('BLR-1 · BLR-1 store → BLR-2 · BLR-2 store');
    expect(html).toContain('Record what arrived');
    expect(html).toContain('Cancel the transfer');
    expect(html).toContain(`name="sent" value="10"`);
    // History: the discrepancy, its reason, and a reversal while it is open.
    expect(html).toContain('Received 8 · damaged 1 · short 1');
    expect(html).toContain('One cracked, one lost');
    expect(html).toContain('Reverse the transfer');
    expect(html).toContain('The 1 damaged and 1 missing stay written off.');
    // The figures are core-api's totals over every transfer, not the rows listed.
    const figure = (label: string) =>
      html.match(new RegExp(`<dt[^>]*>${label}</dt><dd[^>]*>([^<]+)</dd>`))?.[1];
    expect(figure('On the way')).toBe('3');
    expect(figure('Units on the way')).toBe('25');
    expect(figure('Overdue')).toBe('1');
    expect(figure('Arrived short or damaged')).toBe('4');
    // Send stock offers the free units and only open addresses.
    expect(html).toContain('Send the units');
    expect(html).toContain('Grey floor tile at BLR-1 (36 free)');
    expect(html).not.toContain('OLD-1 · OLD-1 store</option>');
    // Each form has its own key.
    const keys = html.match(/name="idempotencyKey" value="([^"]+)"/g) ?? [];
    expect(keys.length).toBeGreaterThanOrEqual(4);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('says when transfers are switched off, and sends nothing then', async () => {
    fake.stockTransfers.mockResolvedValue(view({ enabled: false }));
    const html = await render();
    expect(html).toContain('Branch transfers are not switched on for your business');
    expect(html).not.toContain('Send the units');
    // What is already on the way can still arrive.
    expect(html).toContain('Record what arrived');
  });

  it('shows a member everything and no forms', async () => {
    fake.isOwner = false;
    const html = await render();
    expect(html).toContain('On the way');
    expect(html).not.toContain('Record what arrived');
    expect(html).not.toContain('Reverse the transfer');
    expect(html).not.toContain('Send the units');
  });

  it('says there is nothing on the way, and how to start, when there is none', async () => {
    fake.stockTransfers.mockResolvedValue(view({ transfers: [] }));
    fake.offers.mockResolvedValue([offer(FROM, WAREHOUSE)]);
    const html = await render();
    expect(html).toContain('Nothing on the way');
    expect(html).toContain('list the same product at two of your open addresses');
    expect(html).not.toContain('History</caption>');
  });
});

describe('the actions', () => {
  const SEND = { fromOfferId: FROM, toLocationId: SHOP, quantity: '10', reference: 'DC-114' };

  it('sends with the form’s key and says it is on the way', async () => {
    fake.post.mockResolvedValue({ data: transfer() });
    expect(await landed(sendTransfer(form(SEND)))).toBe('redirect /transfers?notice=transfer_sent');
    expect(fake.post).toHaveBeenCalledWith('/v1/orgs/{orgId}/stock-transfers', {
      params: { path: { orgId: fake.org }, header: { 'idempotency-key': KEY } },
      body: { fromOfferId: FROM, toLocationId: SHOP, quantity: 10, reference: 'DC-114' },
    });
  });

  it('says core-api’s refusal at the form, in the page’s words', async () => {
    fake.post.mockResolvedValue({ error: { error: { code: 'OUT_OF_STOCK' } } });
    expect(await landed(sendTransfer(form(SEND)))).toBe(
      'redirect /transfers?error=transfer_short#send',
    );
  });

  it('never reaches core-api with a wrong form, no key, or as a member', async () => {
    expect(await landed(sendTransfer(form({ ...SEND, quantity: '0' })))).toContain(
      'error=transfer_quantity#send',
    );
    expect(await landed(sendTransfer(form({ ...SEND, idempotencyKey: '' })))).toContain(
      'error=form#send',
    );
    expect(await landed(receiveTransfer(form({ transferId: 'sxf_bad', received: '1' })))).toContain(
      'error=form',
    );
    expect(
      await landed(receiveTransfer(form({ transferId: MOVING, sent: '', received: '1' }))),
    ).toContain(`error=form#${MOVING}`);
    fake.isOwner = false;
    expect(await landed(sendTransfer(form(SEND)))).toContain('error=owners_only');
    expect(fake.post).not.toHaveBeenCalled();
  });

  it('receives, cancels and reverses, each once per key', async () => {
    fake.post.mockResolvedValue({ data: transfer() });
    const receipt = form({
      transferId: MOVING,
      sent: '10',
      received: '8',
      damaged: '1',
      reason: 'Cracked',
    });
    expect(await landed(receiveTransfer(receipt))).toBe(
      'redirect /transfers?notice=transfer_received',
    );
    expect(fake.post).toHaveBeenLastCalledWith(
      '/v1/orgs/{orgId}/stock-transfers/{transferId}/receipt',
      {
        params: {
          path: { orgId: fake.org, transferId: MOVING },
          header: { 'idempotency-key': KEY },
        },
        body: { received: 8, damaged: 1, reason: 'Cracked' },
      },
    );
    const short = form({ transferId: MOVING, sent: '10', received: '8', damaged: '0' });
    expect(await landed(receiveTransfer(short))).toBe(
      `redirect /transfers?error=receipt_reason#${MOVING}`,
    );
    expect(
      await landed(cancelTransfer(form({ transferId: MOVING, reason: 'Van broke down' }))),
    ).toBe('redirect /transfers?notice=transfer_cancelled');
    expect(fake.post).toHaveBeenLastCalledWith(
      '/v1/orgs/{orgId}/stock-transfers/{transferId}/cancel',
      expect.objectContaining({ body: { reason: 'Van broke down' } }),
    );
    fake.post.mockResolvedValue({ error: { error: { code: 'STOCK_BELOW_RESERVED' } } });
    expect(await landed(reverseTransfer(form({ transferId: DONE, reason: 'Wrong shop' })))).toBe(
      `redirect /transfers?error=transfer_sold#${DONE}`,
    );
    expect(fake.post).toHaveBeenLastCalledWith(
      '/v1/orgs/{orgId}/stock-transfers/{transferId}/reversal',
      expect.objectContaining({ body: { reason: 'Wrong shop' } }),
    );
    expect(await landed(cancelTransfer(form({ transferId: MOVING, reason: 'x' })))).toBe(
      `redirect /transfers?error=reason#${MOVING}`,
    );
  });
});
