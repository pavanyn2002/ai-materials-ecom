// Multi-city (docs/design/cities.md C5, C6): the platform's own invoices are issued by its GST
// registration in the supply's state (the city's), numbered in that registration's own gap-free
// series; a state without a registration falls back to the head office; GSTR-8 is filed per state
// for the suppliers registered there, and each state's TCS reconciles with the postings.
import fc from 'fast-check';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { issuerFor, type SettingValue } from '../src/settings';
import { activePayee, fundedHold, kyc, releaseHold, VENDOR, VENDOR_9_5, WORKED } from './fixtures';
import { startHarness, type Harness } from './harness';
import { SHIPPED } from './settings-fixtures';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const HEAD = '29AAAAA0000A1Z5';
/** Clearly fake test registrations (D30), as the local seed has them. */
const TELANGANA = { gstin: '36AAAAA0000A1Z5', address: 'Test office, Hyderabad, Telangana' };
const VENDOR_HYD = 'org_01M4T0000000000000000VEND3';

/** The platform registered in Telangana from `from` (a dated brand.legal value in scope state:36). */
function registerTelangana(from: Date) {
  h.settings.rows.push(
    {
      key: 'brand.legal.gstin',
      value: TELANGANA.gstin,
      from,
      scope: 'state:36',
      id: 'cfv_tg_gstin',
    },
    {
      key: 'brand.legal.address',
      value: TELANGANA.address,
      from,
      scope: 'state:36',
      id: 'cfv_tg_address',
    },
  );
}

/**
 * A minute no other test has read (the reader caches values per minute and scope, across tests):
 * each test starts on a day of its own, on a whole minute.
 */
function freshMinute(day: number) {
  h.clock.set(new Date(Date.UTC(2026, 10, day, 6, 0)));
  return h.clock.now();
}

const list = async (query: Record<string, string>) =>
  (await h.client('finance-1').GET('/v1/invoices', { params: { query } })).data?.invoices ?? [];

/** An unregistered vendor's job in a state: commission, platform fee and the 9(5) invoice. */
const job95 = (customerStateCode: string) => ({
  payeeRef: VENDOR_9_5,
  payeeKind: 'vendor' as const,
  gstClassification: 'unregistered' as const,
  supplyPaise: '1000000',
  gst95Paise: '180000',
  platformFeePaise: '9900',
  platformFeeGstPaise: '1782',
  commissionPaise: '100000',
  commissionGstPaise: '18000',
  tdsPaise: '1000',
  serviceSacCode: '995461',
  customerStateCode,
});

describe('the platform invoices from its registration in the supply’s state', () => {
  it('issues a Hyderabad job’s invoices from the Telangana GSTIN, in that GSTIN’s own series', async () => {
    registerTelangana(freshMinute(2));
    await activePayee(h, VENDOR_9_5, 'unregistered');
    // One job in Bengaluru, then one in Hyderabad, then another in Bengaluru.
    const issued = [];
    for (const state of ['29', '36', '29']) {
      const { hold } = await fundedHold(h, 1_191_682n);
      const res = await releaseHold(h, 'svc-projects', hold.id, job95(state));
      expect(res.response.status, JSON.stringify(res.error)).toBe(200);
      issued.push(Object.fromEntries((await list({ holdId: hold.id })).map((i) => [i.kind, i])));
    }
    const [blr1, hyd, blr2] = issued;
    for (const kind of ['commission', 'platform_fee', 'service_9_5']) {
      expect(hyd![kind]).toMatchObject({ issuerGstin: TELANGANA.gstin });
      expect(blr1![kind]).toMatchObject({ issuerGstin: HEAD });
      expect(blr2![kind]).toMatchObject({ issuerGstin: HEAD });
    }
    // Rule 46 per registration: Telangana's first invoices are its own 000001s, and the head
    // office's series runs on without a gap.
    expect(hyd!.service_9_5).toMatchObject({ number: 'SV/2627/000001', placeOfSupply: '36' });
    expect(blr1!.service_9_5).toMatchObject({ number: 'SV/2627/000001' });
    expect(blr2!.service_9_5).toMatchObject({ number: 'SV/2627/000002' });
    // The customer is in Telangana and so is the issuer: CGST and SGST, not IGST.
    expect([hyd!.service_9_5!.cgst, hyd!.service_9_5!.igst].map((m) => m.amountPaise)).toEqual([
      '90000',
      '0',
    ]);
    // The document carries the Telangana registration's address with the entity's PAN and CIN.
    const [row] = (
      await h.service.db.execute<{ platform_issuer: Record<string, string> }>(
        sql`select platform_issuer from invoices where id = ${hyd!.service_9_5!.id}`,
      )
    ).rows;
    expect(row?.platform_issuer).toMatchObject({
      gstin: TELANGANA.gstin,
      address: TELANGANA.address,
      entityName: SHIPPED['brand.legal.entity_name'],
      pan: SHIPPED['brand.legal.pan'],
    });
    // Payments asked core-api for the state's values, not only the head office's.
    expect(h.settings.scopes).toContain('state:36');
    // Ops find the platform's invoices by registration.
    const telangana = await list({ platformGstin: TELANGANA.gstin });
    expect(telangana.map((i) => i.kind).sort()).toEqual([
      'commission',
      'platform_fee',
      'service_9_5',
    ]);
  });

  it('charges IGST on a Hyderabad registration’s commission to a Bengaluru vendor', async () => {
    registerTelangana(freshMinute(3));
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    const res = await releaseHold(h, 'svc-projects', hold.id, {
      ...WORKED,
      customerStateCode: '36',
      payeeStateCode: '29',
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    const [commission] = await list({ holdId: hold.id });
    expect(commission).toMatchObject({
      issuerGstin: TELANGANA.gstin,
      number: 'CM/2627/000001',
      placeOfSupply: '29',
    });
    expect([commission?.cgst, commission?.igst].map((m) => m?.amountPaise)).toEqual([
      '0',
      '180000',
    ]);
  });

  it('issues from the head office where the platform has no registration in the state', async () => {
    freshMinute(4);
    await activePayee(h, VENDOR_9_5, 'unregistered');
    const { hold } = await fundedHold(h, 1_191_682n);
    const res = await releaseHold(h, 'svc-projects', hold.id, job95('33'));
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    const all = await list({ holdId: hold.id });
    expect(all.every((i) => i.issuerGstin === HEAD)).toBe(true);
    // An inter-state supply from the head office: IGST.
    const service = all.find((i) => i.kind === 'service_9_5');
    expect([service?.cgst, service?.igst].map((m) => m?.amountPaise)).toEqual(['0', '180000']);
  });

  it('keeps the registration an invoice was issued under when a later one starts', async () => {
    await activePayee(h, VENDOR_9_5, 'unregistered');
    freshMinute(5);
    const before = await fundedHold(h, 1_191_682n);
    await releaseHold(h, 'svc-projects', before.hold.id, job95('36'));
    registerTelangana(freshMinute(6));
    const after = await fundedHold(h, 1_191_682n);
    await releaseHold(h, 'svc-projects', after.hold.id, job95('36'));
    expect((await list({ holdId: before.hold.id })).every((i) => i.issuerGstin === HEAD)).toBe(
      true,
    );
    expect(
      (await list({ holdId: after.hold.id })).every((i) => i.issuerGstin === TELANGANA.gstin),
    ).toBe(true);
  });
});

describe('a state registration without its own address (M1)', () => {
  it('issues nothing until the state has its address', async () => {
    const from = freshMinute(8);
    h.settings.rows.push({
      key: 'brand.legal.gstin',
      value: TELANGANA.gstin,
      from,
      scope: 'state:36',
      id: 'cfv_tg_only',
    });
    await activePayee(h, VENDOR_9_5, 'unregistered');
    const { hold } = await fundedHold(h, 1_191_682n);
    const refused = await releaseHold(h, 'svc-projects', hold.id, job95('36'));
    expect(refused.error?.error.code).toBe('REGISTRATION_INCOMPLETE');
    expect(await list({ holdId: hold.id })).toEqual([]);
  });
});

describe('series per registration (property)', () => {
  // Up to 48 releases on Postgres: 120 s, as the file's 30 s is too little on a loaded gate VM.
  it('numbers each registration’s invoices 1..n of each kind, whatever the order of states', async () => {
    registerTelangana(freshMinute(7));
    await activePayee(h, VENDOR_9_5, 'unregistered');
    let hydJobs = 0;
    let jobs = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom('29', '36', '33'), { maxLength: 6 }),
        async (states) => {
          for (const state of states) {
            const { hold } = await fundedHold(h, 1_191_682n);
            const res = await releaseHold(h, 'svc-projects', hold.id, job95(state));
            expect(res.response.status, JSON.stringify(res.error)).toBe(200);
          }
          jobs += states.length;
          hydJobs += states.filter((s) => s === '36').length;
          // Invoices are never deleted (I2), so the series are checked as they grow, run on run.
          const rows = (
            await h.service.db.execute<{ issuer_gstin: string; kind: string; number: string }>(
              sql`select issuer_gstin, kind, number from invoices`,
            )
          ).rows;
          const groups = new Map<string, number[]>();
          for (const r of rows) {
            const key = `${r.issuer_gstin}|${r.kind}`;
            groups.set(key, [...(groups.get(key) ?? []), Number(r.number.split('/').at(-1))]);
          }
          for (const [key, numbers] of groups) {
            const sorted = [...numbers].sort((a, b) => a - b);
            expect(sorted, key).toEqual(sorted.map((_, i) => i + 1));
          }
          // Telangana issues exactly its own state's jobs; the rest are the head office's.
          expect(rows.filter((r) => r.issuer_gstin === TELANGANA.gstin)).toHaveLength(hydJobs * 3);
          expect(rows).toHaveLength(jobs * 3);
        },
      ),
      { numRuns: 8 },
    );
  }, 120_000);

  it('picks the state’s registration only when its GSTIN is that state’s', () => {
    // Rows read in a state: its own values have row ids, the rest are the head office's.
    const rows = (values: Record<string, string>): Map<string, SettingValue> =>
      new Map(
        Object.entries({ ...SHIPPED, ...values }).map(([key, value]) => [
          key,
          { key, rowId: key in values ? `cfv_${key}` : null, value },
        ]),
      );
    const telangana = {
      'brand.legal.gstin': TELANGANA.gstin,
      'brand.legal.address': TELANGANA.address,
    };
    const head = rows({});
    expect(issuerFor(head, rows(telangana), '36')).toMatchObject({
      issuer: { gstin: TELANGANA.gstin, address: TELANGANA.address },
      headOffice: false,
    });
    // M1: a state's GSTIN without its own address issues nothing, never the head office's address.
    expect(() => issuerFor(head, rows({ 'brand.legal.gstin': TELANGANA.gstin }), '36')).toThrow(
      /no address of its own/,
    );
    // No row in the state: core-api answers the default, which is the head office's.
    expect(issuerFor(head, rows({}), '36')).toMatchObject({
      issuer: { gstin: HEAD },
      headOffice: true,
    });
    // A value that names another state is never used for this one.
    expect(
      issuerFor(head, rows({ 'brand.legal.gstin': '33AAAAA0000A1Z5' }), '36').issuer.gstin,
    ).toBe(HEAD);
    expect(issuerFor(head, null, undefined).headOffice).toBe(true);
  });
});

describe('GSTR-8 per state', () => {
  /** A Telangana-registered vendor (its sub-merchant GSTIN starts with 36). */
  async function hyderabadVendor() {
    const res = await h.client('svc-vendor-network').POST('/v1/sub-merchants', {
      body: { ...kyc(VENDOR_HYD, 'registered'), gstin: '36ABCDE1234F1Z5' },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    const account = h.provider.accounts.get(VENDOR_HYD);
    await h.webhook({
      type: 'submerchant.updated',
      providerAccountRef: account?.providerAccountRef as string,
      status: 'activated',
    });
  }

  it('files each state’s suppliers under the platform’s registration there, each reconciled', async () => {
    h.clock.set(new Date('2026-10-05T06:00:00.000Z'));
    registerTelangana(new Date('2026-10-01T00:00:00.000Z'));
    await activePayee(h);
    await hyderabadVendor();
    const release = async (payeeRef: string, taxable: bigint, state: string) => {
      const gst = (taxable * 18n) / 100n;
      const tcs = (taxable * 5n) / 1000n;
      const { hold } = await fundedHold(h, taxable + gst);
      const res = await releaseHold(h, 'svc-projects', hold.id, {
        payeeRef,
        payeeKind: 'vendor',
        gstClassification: 'registered',
        supplyPaise: String(taxable + gst),
        supplyTaxablePaise: String(taxable),
        commissionPaise: String(taxable / 10n),
        commissionGstPaise: String(((taxable / 10n) * 18n) / 100n),
        tdsPaise: String(taxable / 1000n),
        tcsCgstPaise: String(tcs / 2n),
        tcsSgstPaise: String(tcs - tcs / 2n),
        customerStateCode: state,
        payeeStateCode: state,
      });
      expect(res.response.status, JSON.stringify(res.error)).toBe(200);
      h.clock.advance(3_600_000);
    };
    await release(VENDOR, 1_000_000n, '29');
    await release(VENDOR_HYD, 2_000_000n, '36');
    await release(VENDOR_HYD, 4_000_000n, '36');

    const gstr8 = async (state?: string) =>
      (
        await h.client('finance-1').GET('/v1/tax/gstr8', {
          params: { query: { month: '2026-10', ...(state ? { state } : {}) } },
        })
      ).data!;
    const all = await gstr8();
    expect(all.reconciled).toBe(true);
    expect(all.states).toEqual([
      expect.objectContaining({
        stateCode: '29',
        platformGstin: HEAD,
        suppliers: 1,
        reconciled: true,
      }),
      expect.objectContaining({
        stateCode: '36',
        platformGstin: TELANGANA.gstin,
        suppliers: 1,
        reconciled: true,
      }),
    ]);
    // The states add up to the month.
    const sum = all.states.reduce((s, x) => s + BigInt(x.reportedTcs.amountPaise), 0n);
    expect(String(sum)).toBe(all.reportedTcs.amountPaise);
    expect(all.states[1]?.taxable.amountPaise).toBe('6000000');
    expect(all.states[1]?.postedTcs.amountPaise).toBe('30000');

    const telangana = await gstr8('36');
    expect(telangana.stateCode).toBe('36');
    expect(telangana.suppliers.map((s) => [s.gstin, s.stateCode, s.partyRef])).toEqual([
      ['36ABCDE1234F1Z5', '36', VENDOR_HYD],
    ]);
    expect(telangana.reportedTcs.amountPaise).toBe('30000');
    expect(telangana.postedTcs.amountPaise).toBe('30000');
    expect(telangana.reconciled).toBe(true);
    // A state with no suppliers that month has an empty return.
    const tamilNadu = await gstr8('33');
    expect(tamilNadu.suppliers).toEqual([]);
    expect(tamilNadu.states).toEqual([]);
    expect(tamilNadu.reconciled).toBe(true);
  });
});
