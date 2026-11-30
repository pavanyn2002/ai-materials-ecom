// GSTR-2B reconciliation (docs/design/gstr2b-reconciliation.md §8; FG-29), through the routes on
// Postgres, with the synthetic files in `test/fixtures/gstr2b/`: the books hold an outside
// supplier's two invoices (FG-23), a platform order's tax invoice issued in its seller's name and a
// supplier document the business recorded on that order (TD-15). A 2B imported as JSON (another
// GSTIN, another period and a future one refused; a replay by key the same import; another body
// under the key refused) gives each outcome with its totals, and tells the owners once; the
// portal's sheets as CSV supersede it; the export; follow-ups, stale once the item moved; a member
// without money, a purchaser, another business refused; Payments down answering 503. Every GSTIN
// here is made up, with a valid check character.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { and, eq } from 'drizzle-orm';
import { outboxEvents } from '@platform/outbox';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { networkParties } from './schema';
import { mediaObjects } from '../src/modules/media';
import { budgetFixtures, type Client } from './budget-fixtures';
import { SELLER } from './commerce-fixtures';
import { ORG_T, startHarness, type Harness } from './harness';

let h: Harness;
const f = budgetFixtures(() => h);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  f.m.reset();
});

const owner = () => h.client('trade-owner');
const partner = () => h.client('trade-partner');
const purchaser = () => h.client('trade-purchaser');
const receiver = () => h.client('trade-receiver');
const member = () => h.client('trade-member');
const stranger = () => h.client('org-owner');

type Res<T = unknown> = { response: Response; error?: unknown; data?: T };
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;
const reason = (res: { error?: unknown }) =>
  (res.error as { error?: { details?: { reason?: string } } } | undefined)?.error?.details?.reason;
const ok = <T>(res: Res<T>, status = 200): T => {
  expect(res.response.status, JSON.stringify(res.error)).toBe(status);
  return res.data as T;
};

function call<T = unknown>(
  who: Client,
  method: 'GET' | 'POST',
  path: string,
  pathParams: Record<string, string>,
  body?: unknown,
  key?: string | null,
  query?: Record<string, string>,
): Promise<Res<T>> {
  const header = key === null ? undefined : { 'idempotency-key': key ?? randomUUID() };
  return (who[method] as (p: string, o: unknown) => Promise<Res<T>>).call(who, path, {
    params: {
      path: pathParams,
      ...(header && method !== 'GET' ? { header } : {}),
      ...(query ? { query } : {}),
    },
    ...(body !== undefined ? { body } : {}),
  });
}

interface Item {
  key: string;
  outcome: string;
  differences: string[];
  supplierGstin: string;
  twoB: { number: string; eligibleItcPaise: string } | null;
  books: { source: string; id: string; number: string } | null;
  followUp: { status: string; note: string | null; stale: boolean } | null;
}
interface Totals {
  count: number;
  taxablePaise: string;
  taxPaise: string;
  eligibleItcPaise: string;
  atRiskItcPaise: string;
}
interface Result {
  import: { id: string; period: string; parserVersion: string; warnings: { code: string }[] };
  totals: Record<string, Totals>;
  items: Item[];
  allCount: number;
  may: { manage: boolean };
}
interface Imported {
  import: { id: string; entriesCount: number; warningsCount: number; parserVersion: string };
  replayed: boolean;
  notified: boolean | null;
}

const ORG = { orgId: ORG_T };
const OCT = { orgId: ORG_T, period: '2026-10' };
/** Made-up suppliers with valid check characters (never a real registration). */
const ZENITH = '29AAACZ1111A1ZZ';
const SELLER_GSTIN = '29AAECK1234M1ZD';
const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/gstr2b/${name}`, import.meta.url), 'utf8');
const rupees = (paise: bigint) => `${paise / 100n}.${String(paise % 100n).padStart(2, '0')}`;

const PDF = new TextEncoder().encode('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n');
async function upload(who: Client): Promise<string> {
  const signed = await who.POST('/v1/media/uploads', {
    body: {
      purpose: 'supplier_invoice',
      contentType: 'application/pdf',
      sizeBytes: PDF.byteLength,
      orgId: ORG_T,
    } as never,
  });
  expect(signed.response.status, JSON.stringify(signed.error)).toBe(201);
  const id = signed.data!.id;
  const [row] = await h.deps.db.select().from(mediaObjects).where(eq(mediaObjects.id, id));
  h.mediaStore.upload(row!.storageKey, PDF, 'application/pdf');
  const done = await who.POST('/v1/media/{mediaId}/complete', {
    params: { path: { mediaId: id } },
  });
  expect(done.response.status, JSON.stringify(done.error)).toBe(200);
  return id;
}

/** A supplier document of `taxable` paise at `rateBps`, recorded on `path` and confirmed. */
async function document(
  path: string,
  params: Record<string, string>,
  number: string,
  taxable: bigint,
  rateBps: number,
  gstin: string,
) {
  const gst = (taxable * BigInt(rateBps) + 5000n) / 10000n;
  const recorded = ok(
    await call<{ id: string; version: number }>(receiver(), 'POST', path, params, {
      kind: 'invoice',
      number,
      issuedOn: h.clock.now().toISOString().slice(0, 10),
      supplierGstin: gstin,
      lines: [
        {
          lineNo: 1,
          description: 'Goods',
          quantity: '1',
          taxablePaise: String(taxable),
          gstRateBps: rateBps,
          gstPaise: String(gst),
        },
      ],
      totalPaise: String(taxable + gst),
      fileId: await upload(receiver()),
    }),
    201,
  );
  ok(
    await call(
      receiver(),
      'POST',
      `${path}/{documentId}/confirm`,
      { ...params, documentId: recorded.id },
      {
        version: recorded.version,
      },
    ),
  );
  return recorded.id;
}

/**
 * The books for October 2026: Zenith's invoices ZCT-0042 (₹38,000 + 28%) and ZCT/51 (₹9,500 +
 * 28%) on an outside order; tiles bought on the platform for the firm's site, invoiced by Payments
 * in the seller's name on 16 October; and the seller's own invoice ZEL/77 the business recorded
 * on that order.
 */
async function books() {
  h.clock.set(new Date('2026-10-12T05:00:00.000Z'));
  const { site, tiles } = await f.firmWithSite();
  await h.deps.db
    .update(networkParties)
    .set({ gstin: SELLER_GSTIN })
    .where(eq(networkParties.orgId, SELLER));
  // FG-23: the outside supplier, an order issued to it, and its two invoices.
  const supplier = ok(
    await call<{ id: string }>(purchaser(), 'POST', '/v1/orgs/{orgId}/outside-suppliers', ORG, {
      name: 'Zenith Cement Traders',
      gstin: ZENITH,
      city: 'Bengaluru',
      stateCode: '29',
    }),
    201,
  );
  const drafted = ok(
    await call<{ order: { id: string; version: number } }>(
      purchaser(),
      'POST',
      '/v1/orgs/{orgId}/outside-purchase-orders',
      ORG,
      {
        supplierId: supplier.id,
        contextId: site.id,
        lines: [
          {
            description: 'OPC 53 cement',
            unit: 'BAG',
            quantity: 200,
            ratePaise: '38000',
            gstRateBps: 2800,
          },
        ],
      },
    ),
    201,
  );
  const poId = drafted.order.id;
  ok(
    await call(
      owner(),
      'POST',
      '/v1/orgs/{orgId}/outside-purchase-orders/{poId}/issue',
      { orgId: ORG_T, poId },
      { version: drafted.order.version },
    ),
  );
  const outside = '/v1/orgs/{orgId}/outside-purchase-orders/{poId}/documents';
  await document(outside, { orgId: ORG_T, poId }, 'ZCT-0042', 3_800_000n, 2800, ZENITH);
  h.clock.set(new Date('2026-10-20T05:00:00.000Z'));
  await document(outside, { orgId: ORG_T, poId }, 'ZCT/51', 950_000n, 2800, ZENITH);
  // A platform purchase for the site, dispatched (and so invoiced) on 16 October.
  h.clock.set(new Date('2026-10-14T05:00:00.000Z'));
  await f.buyForFirm(owner());
  await f.addLine(owner(), tiles, 10);
  const placed = await f.checkOut(owner(), site.id);
  expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
  const checkout = (placed.data as { checkout: { orders: { id: string }[] } }).checkout;
  await f.m.pay(checkout);
  const orderId = checkout.orders[0]!.id;
  const seller = h.client('seller-owner');
  ok(
    (await seller.POST('/v1/orgs/{orgId}/seller-orders/{id}/accept', {
      params: { path: { orgId: SELLER, id: orderId } },
      body: { promisedDate: '2026-10-20' },
    })) as Res,
  );
  h.clock.set(new Date('2026-10-16T05:00:00.000Z'));
  ok(
    (await seller.POST('/v1/orgs/{orgId}/seller-orders/{id}/dispatch', {
      params: { path: { orgId: SELLER, id: orderId } },
      body: { vehicleNumber: 'KA01AB1234' },
    })) as Res,
  );
  const invoice = h.orderInvoices.issued.find((i) => i.kind === 'supply')!;
  expect(invoice).toBeDefined();
  // TD-15: the seller's own invoice the business was handed, on the platform order.
  const recorded = await document(
    '/v1/orgs/{orgId}/matching/{orderId}/documents',
    { orgId: ORG_T, orderId },
    'ZEL/77',
    10_000n,
    1800,
    SELLER_GSTIN,
  );
  h.clock.set(new Date('2026-11-15T05:00:00.000Z'));
  return { poId, orderId, invoice, recorded };
}

/** The JSON fixture with the platform invoice added, as the portal would list it. */
function portalJson(
  invoice: { number: string; taxablePaise: bigint; totalPaise: bigint },
  change: (data: Record<string, unknown>) => void = () => {},
) {
  const file = JSON.parse(fixture('gstr2b-2026-10.json')) as {
    data: Record<string, unknown> & { docdata: { b2b: unknown[] } };
  };
  const gst = invoice.totalPaise - invoice.taxablePaise;
  file.data.docdata.b2b.push({
    ctin: SELLER_GSTIN,
    trdnm: 'Anchor Seller',
    supprd: '102026',
    inv: [
      {
        inum: invoice.number,
        typ: 'R',
        dt: '16-10-2026',
        val: rupees(invoice.totalPaise),
        pos: '29',
        rev: 'N',
        itcavl: 'Y',
        txval: rupees(invoice.taxablePaise),
        igst: 0,
        cgst: rupees(gst / 2n),
        sgst: rupees(gst - gst / 2n),
        cess: 0,
      },
    ],
  });
  // Its ITC summary counts it too (6,220.00 each of CGST and SGST before it).
  const summary = (
    file.data['itcsumm'] as { itcavl: { nonrevsup: { b2b: Record<string, unknown> } } }
  ).itcavl.nonrevsup.b2b;
  summary['cgst'] = rupees(622_000n + gst / 2n);
  summary['sgst'] = rupees(622_000n + gst - gst / 2n);
  change(file.data);
  return JSON.stringify(file);
}

const importJson = (
  content: string,
  period = '2026-10',
  key?: string | null,
  who: Client = owner(),
) =>
  call<Imported>(
    who,
    'POST',
    '/v1/orgs/{orgId}/gstr2b/imports',
    ORG,
    { period, files: [{ name: 'gstr2b.json', format: 'json', content }] },
    key,
  );
const result = (query?: Record<string, string>, who: Client = owner()) =>
  call<Result>(who, 'GET', '/v1/orgs/{orgId}/gstr2b/{period}', OCT, undefined, undefined, query);
const atRisk = () =>
  h.deps.db
    .select()
    .from(outboxEvents)
    .where(eq(outboxEvents.type, 'commerce.itc_reconciliation.at_risk.v1'));

describe('a GSTR-2B imported and reconciled (G-I1 to G-M3, G-N1)', () => {
  it('refuses another registration’s, another period’s and a future one; replays by key', async () => {
    const { invoice } = await books();
    expect(reason(await importJson(portalJson(invoice, (d) => (d['gstin'] = ZENITH))))).toBe(
      'GSTIN_MISMATCH',
    );
    expect(reason(await importJson(portalJson(invoice), '2026-09'))).toBe('PERIOD_MISMATCH');
    expect(reason(await importJson(portalJson(invoice), '2026-12'))).toBe('PERIOD_INVALID');
    expect(reason(await importJson('{"not": "a 2b"}'))).toBe('NO_SECTIONS');
    const key = randomUUID();
    const first = ok(await importJson(portalJson(invoice), '2026-10', key), 201);
    expect(first).toMatchObject({ replayed: false, notified: true });
    expect(first.import).toMatchObject({ entriesCount: 6, parserVersion: 'gstr2b-json/1' });
    const again = ok(await importJson(portalJson(invoice), '2026-10', key));
    expect(again).toMatchObject({
      replayed: true,
      notified: null,
      import: { id: first.import.id },
    });
    expect(code(await importJson(fixture('gstr2b-2026-10.json'), '2026-10', key))).toBe(
      'IDEMPOTENCY_MISMATCH',
    );
    // The owners were told once: one document in the books is not in the 2B.
    const events = await atRisk();
    expect(events).toHaveLength(1);
    expect((events[0]!.envelope as { data: unknown }).data).toMatchObject({
      orgId: ORG_T,
      period: '2026-10',
      count: 1,
    });
  });

  it('gives each outcome with its totals, and the export', async () => {
    const { invoice, recorded } = await books();
    ok(await importJson(portalJson(invoice)), 201);
    const r = ok(await result());
    const by = (outcome: string) => r.items.filter((i) => i.outcome === outcome);
    expect(by('matched').map((i) => [i.twoB!.number, i.books!.source])).toEqual([
      ['zct/0042', 'outside'],
      [invoice.number, 'platform'],
    ]);
    expect(by('mismatch').map((i) => [i.twoB!.number, i.books!.number, i.differences])).toEqual([
      ['ZCT/0051', 'ZCT/51', ['taxable', 'tax']],
    ]);
    expect(by('in_2b_only').map((i) => i.twoB!.number)).toEqual(['ZS-777', 'ZT/9A', 'ZCN/3']);
    expect(by('in_books_only').map((i) => [i.books!.source, i.books!.id])).toEqual([
      ['recorded', recorded],
    ]);
    expect(r.import.warnings.map((w) => w.code)).toEqual([
      'SECTION_SKIPPED',
      'ENTRY_GSTIN_INVALID',
    ]);
    // Eligible ITC from 2B: ZS-777 is not available; the credit note reduces it.
    expect(r.totals['in_2b_only']).toMatchObject({
      count: 3,
      eligibleItcPaise: String(900_000n - 18_000n),
    });
    expect(r.totals['matched']!.eligibleItcPaise).toBe(
      String(1_064_000n + invoice.totalPaise - invoice.taxablePaise),
    );
    expect(r.totals['in_books_only']).toMatchObject({ count: 1, atRiskItcPaise: '1800' });
    expect(r.may).toEqual({ manage: true });
    // Filters, and the export with them.
    expect(ok(await result({ outcome: 'in_2b_only', supplierGstin: ZENITH })).items).toHaveLength(
      1,
    );
    const csv = ok(
      await call<{ filename: string; csv: string }>(
        owner(),
        'GET',
        '/v1/orgs/{orgId}/gstr2b/{period}/export',
        OCT,
      ),
    );
    expect(csv.filename).toBe('gstr2b-2026-10-29AAFCN1234D1Z5.csv');
    expect(csv.csv.trimEnd().split('\r\n')).toHaveLength(r.allCount + 1);
    // Payments down: nothing is guessed.
    h.orderInvoices.down = true;
    expect((await result()).response.status).toBe(503);
    h.orderInvoices.down = false;
  });

  it('lets the portal’s sheets as CSV supersede the JSON', async () => {
    const { invoice } = await books();
    ok(await importJson(portalJson(invoice)), 201);
    const sheets = ok(
      await call<Imported>(owner(), 'POST', '/v1/orgs/{orgId}/gstr2b/imports', ORG, {
        period: '2026-10',
        files: [
          { name: 'B2B', format: 'csv', content: fixture('b2b-2026-10.csv') },
          { name: 'B2B-CDNR', format: 'csv', content: fixture('b2b-cdnr-2026-10.csv') },
        ],
      }),
      201,
    );
    expect(sheets.import).toMatchObject({ entriesCount: 4, parserVersion: 'gstr2b-csv/1' });
    const r = ok(await result());
    expect(r.import.id).toBe(sheets.import.id);
    // The platform invoice is not in these sheets: in the books only, ITC at risk.
    expect(
      r.items
        .filter((i) => i.outcome === 'in_books_only')
        .map((i) => i.books!.source)
        .sort(),
    ).toEqual(['platform', 'recorded']);
    const list = ok(
      await call<{ imports: { id: string }[] }>(owner(), 'GET', '/v1/orgs/{orgId}/gstr2b', ORG),
    );
    expect(list.imports.map((i) => i.id)[0]).toBe(sheets.import.id);
    expect(list.imports).toHaveLength(2);
  });
});

describe('follow-ups (G-F1)', () => {
  it('notes an item, filters by it, goes stale once the item moved, and never changes it', async () => {
    const { invoice } = await books();
    ok(await importJson(portalJson(invoice)), 201);
    const before = ok(await result());
    const mismatch = before.items.find((i) => i.outcome === 'mismatch')!;
    const missing = before.items.find((i) => i.outcome === 'in_books_only')!;
    const note = (itemKey: string, status: string, who: Client = owner(), key?: string) =>
      call<{ id: string; status: string }>(
        who,
        'POST',
        '/v1/orgs/{orgId}/gstr2b/{period}/follow-ups',
        OCT,
        { itemKey, status, note: 'Asked the supplier on 16 Nov' },
        key,
      );
    ok(await note(missing.key, 'followed_up'), 201);
    const key = randomUUID();
    const accepted = ok(await note(mismatch.key, 'accepted', partner(), key), 201);
    expect(ok(await note(mismatch.key, 'accepted', partner(), key), 201).id).toBe(accepted.id);
    expect((await note('2b:nothing', 'accepted')).response.status).toBe(404);
    expect((await note(missing.key, 'accepted', member())).response.status).toBe(403);
    const followed = ok(await result({ followUp: 'followed_up' }));
    expect(followed.items.map((i) => i.key)).toEqual([missing.key]);
    expect(followed.items[0]!.followUp).toMatchObject({
      status: 'followed_up',
      note: 'Asked the supplier on 16 Nov',
      stale: false,
    });
    expect(ok(await result({ followUp: 'open' })).items.map((i) => i.key)).not.toContain(
      missing.key,
    );
    // A wider tolerance makes the mismatch a match: its note is stale, the item open again.
    await f.setting('commerce.gstr2b.amount_tolerance_paise', 100_000);
    const after = ok(await result());
    const moved = after.items.find((i) => i.key === mismatch.key)!;
    expect(moved).toMatchObject({
      outcome: 'matched',
      followUp: { status: 'accepted', stale: true },
    });
    expect(ok(await result({ followUp: 'open' })).items.map((i) => i.key)).toContain(mismatch.key);
    expect(after.allCount).toBe(before.allCount);
  });
});

describe('who may (G1)', () => {
  it('lets owners read and act, and no one else', async () => {
    const { invoice } = await books();
    expect(
      (await importJson(portalJson(invoice), '2026-10', undefined, purchaser())).response.status,
    ).toBe(403);
    expect(
      (await importJson(portalJson(invoice), '2026-10', undefined, stranger())).response.status,
    ).toBe(403);
    ok(await importJson(portalJson(invoice)), 201);
    for (const who of [member(), purchaser(), receiver(), stranger()]) {
      expect((await result(undefined, who)).response.status).toBe(403);
    }
    expect(
      (
        await call(owner(), 'GET', '/v1/orgs/{orgId}/gstr2b/{period}', {
          orgId: ORG_T,
          period: '2026-09',
        })
      ).response.status,
    ).toBe(404);
    // Without a key a write is refused, so a retry never imports twice.
    expect(code(await importJson(portalJson(invoice), '2026-10', null))).toBe(
      'IDEMPOTENCY_KEY_REQUIRED',
    );
    const rows = await h.deps.db
      .select()
      .from(outboxEvents)
      .where(and(eq(outboxEvents.type, 'commerce.itc_reconciliation.at_risk.v1')));
    expect(rows).toHaveLength(1);
  });
});
