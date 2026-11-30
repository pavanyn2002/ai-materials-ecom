// {Brand}'s invoices at release (docs/design/invoices-and-tax.md I1–I4): which invoices a release
// issues, their tax split, consecutive numbering under concurrency, replay and immutability.
import { brand } from '@brand/config';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { invoiceDocuments, invoices } from '../src/db/schema';
import { INVOICE_SHIPPED } from '@platform/templating/documents';
import { invoiceHtml, requestInvoiceDocuments } from '../src/invoices/invoices';
import { activePayee, fundedHold, releaseHold, VENDOR, VENDOR_9_5, WORKED } from './fixtures';
import { CUSTOMER, startHarness, type Harness } from './harness';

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

const paise = (m: { amountPaise: string }) => m.amountPaise;
const list = async (query: Record<string, string> = {}) =>
  (await h.client('finance-1').GET('/v1/invoices', { params: { query } })).data?.invoices ?? [];

describe('invoices at release', () => {
  it('issues one intra-state commission invoice for a registered vendor (the worked example)', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    expect((await releaseHold(h, 'svc-projects', hold.id, WORKED)).response.status).toBe(200);
    const [invoice, ...rest] = await list({ holdId: hold.id });
    expect(rest).toEqual([]);
    expect(invoice).toMatchObject({
      number: 'CM/2627/000001',
      kind: 'commission',
      issuerGstin: '29AAAAA0000A1Z5',
      recipientKind: 'vendor',
      recipientRef: VENDOR,
      recipientGstin: '29ABCDE1234F1Z5',
      placeOfSupply: '29',
      sacCode: '998599',
      documentMediaId: null,
    });
    expect(
      [invoice?.taxable, invoice?.cgst, invoice?.sgst, invoice?.igst, invoice?.total].map(
        (m) => m && paise(m),
      ),
    ).toEqual(['1000000', '90000', '90000', '0', '1180000']);
  });

  it('charges IGST when the payee is in another state', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    await releaseHold(h, 'svc-projects', hold.id, { ...WORKED, payeeStateCode: '27' });
    const [invoice] = await list({ holdId: hold.id });
    expect(invoice).toMatchObject({ placeOfSupply: '27' });
    expect([invoice?.cgst, invoice?.igst].map((m) => m && paise(m))).toEqual(['0', '180000']);
  });

  it('issues commission, platform-fee and 9(5) service invoices for an unregistered vendor', async () => {
    await activePayee(h, VENDOR_9_5, 'unregistered');
    const { hold } = await fundedHold(h, 1_191_682n);
    const res = await releaseHold(h, 'svc-projects', hold.id, {
      payeeRef: VENDOR_9_5,
      payeeKind: 'vendor',
      gstClassification: 'unregistered',
      supplyPaise: '1000000',
      gst95Paise: '180000',
      platformFeePaise: '9900',
      platformFeeGstPaise: '1782',
      commissionPaise: '100000',
      commissionGstPaise: '18000',
      tdsPaise: '1000',
      serviceSacCode: '995461',
    });
    expect(res.response.status).toBe(200);
    const byKind = Object.fromEntries((await list({ holdId: hold.id })).map((i) => [i.kind, i]));
    expect(Object.keys(byKind).sort()).toEqual(['commission', 'platform_fee', 'service_9_5']);
    expect(byKind.commission).toMatchObject({
      number: 'CM/2627/000001',
      recipientRef: VENDOR_9_5,
      recipientGstin: null,
    });
    expect(byKind.platform_fee).toMatchObject({
      number: 'PF/2627/000001',
      recipientKind: 'customer',
      recipientRef: CUSTOMER,
    });
    expect(byKind.service_9_5).toMatchObject({
      number: 'SV/2627/000001',
      sacCode: '995461',
      recipientRef: CUSTOMER,
    });
    expect(paise(byKind.service_9_5?.total ?? { amountPaise: '' })).toBe('1180000');
    expect(
      [byKind.platform_fee?.cgst, byKind.platform_fee?.sgst].map((m) => m && paise(m)),
    ).toEqual(['891', '891']);
  });
});

describe('the service provider on a s.9(5) invoice (consumer-protection-2026.md CP4)', () => {
  const UNREGISTERED = {
    payeeRef: VENDOR_9_5,
    payeeKind: 'vendor' as const,
    gstClassification: 'unregistered' as const,
    supplyPaise: '1000000',
    gst95Paise: '180000',
    commissionPaise: '100000',
    commissionGstPaise: '18000',
    tdsPaise: '1000',
    serviceSacCode: '995461',
  };
  const PARTY = (name: string) =>
    `<strong class="statutory-party" style="font-size:12px !important;font-weight:700 !important">${name}</strong>`;

  it('names the unregistered vendor, at the platform’s size, on the s.9(5) invoice only', async () => {
    await activePayee(h, VENDOR_9_5, 'unregistered');
    const { hold } = await fundedHold(h, 1_180_000n);
    const res = await releaseHold(h, 'svc-projects', hold.id, {
      ...UNREGISTERED,
      serviceProviderName: 'Suresh Plumbing Works',
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    const rows = await h.service.db
      .select()
      .from(invoices)
      .where(sql`hold_id = ${hold.id}`);
    const byKind = Object.fromEntries(rows.map((r) => [r.kind, r]));
    expect(byKind.service_9_5?.providerName).toBe('Suresh Plumbing Works');
    expect(byKind.commission?.providerName).toBeNull();
    const html = invoiceHtml(byKind.service_9_5!);
    expect(html).toContain(`<p>Service provided by ${PARTY('Suresh Plumbing Works')}</p>`);
    // The platform's own name is in the same element, class and inline size as the provider's.
    const issuer = byKind.service_9_5!.platformIssuer?.entityName ?? brand.legal.entityName;
    expect(html).toContain(`<p>${PARTY(issuer)}`);
    expect(invoiceHtml(byKind.commission!)).not.toContain('Service provided by');
  });

  it('prints no provider for a release that did not name one, and refuses one for a registered vendor', async () => {
    await activePayee(h, VENDOR_9_5, 'unregistered');
    const { hold } = await fundedHold(h, 1_180_000n);
    expect((await releaseHold(h, 'svc-projects', hold.id, UNREGISTERED)).response.status).toBe(200);
    const [row] = await h.service.db
      .select()
      .from(invoices)
      .where(sql`hold_id = ${hold.id} and kind = 'service_9_5'`);
    expect(row?.providerName).toBeNull();
    expect(invoiceHtml(row!)).not.toContain('Service provided by');

    await activePayee(h);
    const registered = await fundedHold(h, 11_800_000n);
    const refused = await releaseHold(h, 'svc-projects', registered.hold.id, {
      ...WORKED,
      serviceProviderName: 'Vendor A1 Tiling',
    });
    expect(refused.error?.error).toMatchObject({
      code: 'BREAKDOWN_INVALID_LINE',
      details: { line: 'serviceProviderName' },
    });
  });
});

describe('supplier invoices for registered vendors (milestones.md Q3)', () => {
  const SUPPLIER = { supplierGstin: '29ABCDE1234F1Z5', supplierName: 'Vendor A1 Tiling' };

  it('issues the vendor’s own tax invoice to the customer, in its own series', async () => {
    await activePayee(h);
    const first = await fundedHold(h, 11_800_000n);
    const second = await fundedHold(h, 11_800_000n);
    for (const { hold } of [first, second]) {
      const res = await releaseHold(h, 'svc-projects', hold.id, {
        ...WORKED,
        ...SUPPLIER,
        customerStateCode: '29',
        serviceSacCode: '995454',
      });
      expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    }
    const supply = (await list({ holdId: first.hold.id })).find((i) => i.kind === 'supply');
    expect(supply).toMatchObject({
      number: 'SP/2627/000001',
      issuerGstin: SUPPLIER.supplierGstin,
      issuerName: SUPPLIER.supplierName,
      recipientKind: 'customer',
      recipientRef: CUSTOMER,
      placeOfSupply: '29',
      sacCode: '995454',
    });
    // The supply's taxable value and its GST, intra-state for a Karnataka site.
    expect(
      [supply?.taxable, supply?.cgst, supply?.sgst, supply?.igst, supply?.total].map(
        (m) => m && paise(m),
      ),
    ).toEqual(['10000000', '900000', '900000', '0', '11800000']);
    const numbers = (await list()).map((i) => i.number).sort();
    expect(numbers).toEqual([
      'CM/2627/000001',
      'CM/2627/000002',
      'SP/2627/000001',
      'SP/2627/000002',
    ]);
    const [row] = await h.service.db
      .select()
      .from(invoices)
      .where(sql`kind = 'supply'`)
      .limit(1);
    const html = invoiceHtml(row as typeof invoices.$inferSelect);
    expect(html).toContain('Vendor A1 Tiling');
    expect(html).toContain('on the supplier’s behalf');
  });

  it('charges IGST when the site is in another state than the supplier', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    await releaseHold(h, 'svc-projects', hold.id, {
      ...WORKED,
      ...SUPPLIER,
      customerStateCode: '27',
    });
    const supply = (await list({ holdId: hold.id })).find((i) => i.kind === 'supply');
    expect([supply?.cgst, supply?.igst].map((m) => m && paise(m))).toEqual(['0', '1800000']);
  });

  it('refuses another party’s GSTIN, a missing name, and an unregistered supplier', async () => {
    await activePayee(h);
    await activePayee(h, VENDOR_9_5, 'unregistered');
    const { hold } = await fundedHold(h, 11_800_000n);
    const other = await releaseHold(h, 'svc-projects', hold.id, {
      ...WORKED,
      ...SUPPLIER,
      supplierGstin: '27ABCDE1234F1Z5',
    });
    expect(other.error).toMatchObject({ error: { code: 'BREAKDOWN_INVALID_LINE' } });
    const nameless = await releaseHold(h, 'svc-projects', hold.id, {
      ...WORKED,
      supplierGstin: SUPPLIER.supplierGstin,
    });
    expect(nameless.error).toMatchObject({ error: { code: 'BREAKDOWN_INVALID_LINE' } });
    const small = await fundedHold(h, 1_180_000n);
    const unregistered = await releaseHold(h, 'svc-projects', small.hold.id, {
      payeeRef: VENDOR_9_5,
      payeeKind: 'vendor',
      gstClassification: 'unregistered',
      supplyPaise: '1000000',
      gst95Paise: '180000',
      tdsPaise: '1000',
      ...SUPPLIER,
    });
    expect(unregistered.error).toMatchObject({ error: { code: 'BREAKDOWN_INVALID_LINE' } });
    expect(await list()).toEqual([]);
  });
});

describe('numbering and integrity', () => {
  it('numbers consecutively within a series, even for concurrent releases', async () => {
    await activePayee(h);
    const holds = await Promise.all([1, 2, 3, 4].map(() => fundedHold(h, 11_800_000n)));
    const results = await Promise.all(
      holds.map(({ hold }) => releaseHold(h, 'svc-projects', hold.id, WORKED)),
    );
    expect(results.every((r) => r.response.status === 200)).toBe(true);
    const numbers = (await list()).map((i) => i.number).sort();
    expect(numbers).toEqual([
      'CM/2627/000001',
      'CM/2627/000002',
      'CM/2627/000003',
      'CM/2627/000004',
    ]);
  });

  it('issues nothing more when a release is replayed', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    await releaseHold(h, 'svc-projects', hold.id, WORKED);
    await releaseHold(h, 'svc-projects', hold.id, WORKED);
    expect(await list()).toHaveLength(1);
  });

  it('refuses to change or delete an invoice', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    await releaseHold(h, 'svc-projects', hold.id, WORKED);
    const immutable = {
      cause: expect.objectContaining({ message: expect.stringMatching(/immutable/) }),
    };
    await expect(
      h.service.db.execute(sql`update invoices set total_paise = 1`),
    ).rejects.toMatchObject(immutable);
    await expect(h.service.db.delete(invoices)).rejects.toMatchObject(immutable);
  });

  it('lets finance read invoices, and not other staff or services', async () => {
    expect(
      (await h.client('support').GET('/v1/invoices', { params: { query: {} } })).response.status,
    ).toBe(403);
    expect(
      (await h.client('svc-projects').GET('/v1/invoices', { params: { query: {} } })).response
        .status,
    ).toBe(403);
  });
});

describe('invoice HTML', () => {
  it('carries the Rule 46 fields, escapes text and contains no script', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    await releaseHold(h, 'svc-projects', hold.id, WORKED);
    const [row] = await h.service.db.select().from(invoices);
    const html = invoiceHtml({ ...(row as typeof invoices.$inferSelect), description: '<b>x</b>' });
    for (const text of [
      'CM/2627/000001',
      'GSTIN 29AAAAA0000A1Z5',
      'GSTIN 29ABCDE1234F1Z5',
      '998599',
      '₹11,800',
      'CGST',
      'SGST',
    ]) {
      expect(html).toContain(text);
    }
    expect(html).toContain('&#60;b&#62;x&#60;/b&#62;');
    expect(html).not.toMatch(/<script|src=|href=/i);
  });
});

describe('the issuer on its date (configuration.md C3, R2-75)', () => {
  const RENAMED = {
    'brand.legal.entity_name': 'Tilekart Private Limited',
    'brand.legal.gstin': '27AAAAA0000A1Z3',
    'brand.legal.address': 'Pune, Maharashtra, India',
    'brand.legal.pan': 'AAAAA0000A',
    'brand.legal.cin': 'U00000MH2026PTC000001',
  };

  it('keeps the old issuer on an invoice issued before a change of legal name', async () => {
    await activePayee(h);
    const first = await fundedHold(h, 11_800_000n);
    await releaseHold(h, 'svc-projects', first.hold.id, WORKED);
    // A change of name and registration from an hour on, activated by two people in core-api.
    const from = new Date(h.clock.now().getTime() + 3_600_000);
    for (const [key, value] of Object.entries(RENAMED)) h.settings.rows.push({ key, value, from });
    h.clock.set(new Date(from.getTime() + 60_000));
    const second = await fundedHold(h, 11_800_000n);
    await releaseHold(h, 'svc-projects', second.hold.id, WORKED);

    const rows = await h.service.db.select().from(invoices).orderBy(invoices.issuedAt);
    expect(rows.map((r) => [r.issuerGstin, r.platformIssuer?.entityName])).toEqual([
      ['29AAAAA0000A1Z5', 'Brand Technologies Private Limited'],
      ['27AAAAA0000A1Z3', 'Tilekart Private Limited'],
    ]);
    // Rendered again after the change, the first still names the issuer of its date.
    const before = invoiceHtml(rows[0]!);
    expect(before).toContain('Brand Technologies Private Limited');
    expect(before).toContain('PAN AAAAA0000A · CIN U00000KA2026PTC000000');
    expect(before).not.toContain('Tilekart');
    const after = invoiceHtml(rows[1]!);
    expect(after).toContain('Tilekart Private Limited');
    expect(after).toContain('Pune, Maharashtra, India');
    // The new home state (27) makes a payee in Karnataka (29) inter-state: IGST.
    expect([rows[1]!.cgstPaise, rows[1]!.igstPaise]).toEqual([0n, 180_000n]);
  });

  it('prints the shipped entity on an invoice issued before the setting existed', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    await releaseHold(h, 'svc-projects', hold.id, WORKED);
    const [row] = await h.service.db.select().from(invoices);
    const html = invoiceHtml({ ...row!, platformIssuer: null });
    expect(html).toContain(brand.legal.entityName);
    expect(html).not.toContain('CIN');
  });

  it('issues nothing under an issuer the register cannot give', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    // A minute no earlier test read (the reader caches past minutes for good).
    const at = new Date(h.clock.now().getTime() + 5 * 3_600_000);
    h.clock.set(at);
    h.settings.rows.push({ key: 'brand.legal.gstin', value: 'nope', from: at });
    const res = await releaseHold(h, 'svc-projects', hold.id, WORKED);
    expect(res.response.status).toBe(503);
    expect(await h.service.db.select().from(invoices)).toEqual([]);
  });
});

describe('invoice PDFs', () => {
  it('asks Documents & Media once per invoice, owned by its recipient, and retries after a failure', async () => {
    await activePayee(h, VENDOR_9_5, 'unregistered');
    const { hold } = await fundedHold(h, 1_191_682n);
    await releaseHold(h, 'svc-projects', hold.id, {
      payeeRef: VENDOR_9_5,
      payeeKind: 'vendor',
      gstClassification: 'unregistered',
      supplyPaise: '1000000',
      gst95Paise: '180000',
      platformFeePaise: '9900',
      platformFeeGstPaise: '1782',
      commissionPaise: '100000',
      commissionGstPaise: '18000',
      tdsPaise: '1000',
    });
    const asked: { ownerKind: string; ownerId: string }[] = [];
    let down = true;
    const render = async (input: { ownerKind: 'user' | 'org'; ownerId: string; html: string }) => {
      if (down) throw new Error('core-api unavailable');
      asked.push({ ownerKind: input.ownerKind, ownerId: input.ownerId });
      return `med_01M4T0000000000000000000${String(asked.length).padStart(2, '0')}`;
    };
    await expect(requestInvoiceDocuments(h.services.invoices, render)).rejects.toThrow(
      /unavailable/,
    );
    down = false;
    expect(await requestInvoiceDocuments(h.services.invoices, render)).toBe(3);
    expect(await requestInvoiceDocuments(h.services.invoices, render)).toBe(0);
    expect(asked).toEqual([
      { ownerKind: 'org', ownerId: VENDOR_9_5 },
      { ownerKind: 'user', ownerId: CUSTOMER },
      { ownerKind: 'user', ownerId: CUSTOMER },
    ]);
    expect((await list()).every((i) => i.documentMediaId?.startsWith('med_'))).toBe(true);
  });

  it('prints with the template in force at the invoice’s issue and keeps its ref (R3-30, A3)', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    await releaseHold(h, 'svc-projects', hold.id, WORKED);
    const asked: { at: string }[] = [];
    const ref = {
      kind: 'document_template',
      key: 'invoice.platform:default:en',
      itemId: 'cfi_01M4T00000000000000000000T',
      revision: 2,
    };
    const restyled = INVOICE_SHIPPED.replace(
      '<p class="muted">Ref {{reference}}</p>',
      '<p class="muted">Thank you. Ref {{reference}}</p>',
    );
    const html: string[] = [];
    const render = async (input: { ownerKind: 'user' | 'org'; ownerId: string; html: string }) => {
      html.push(input.html);
      return 'med_01M4T000000000000000000099';
    };
    const templates = async (at: Date) => {
      asked.push({ at: at.toISOString() });
      return [{ key: ref.key, html: restyled, ref }];
    };
    expect(await requestInvoiceDocuments(h.services.invoices, render, templates)).toBe(1);
    const [invoice] = await h.service.db.select().from(invoices);
    expect(asked).toEqual([{ at: invoice!.issuedAt.toISOString() }]);
    expect(html[0]).toContain('Thank you. Ref');
    const [doc] = await h.service.db.select().from(invoiceDocuments);
    expect(doc?.templateRef).toEqual(ref);
  });

  it('keeps no ref when the shipped template printed it', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    await releaseHold(h, 'svc-projects', hold.id, WORKED);
    const render = async () => 'med_01M4T000000000000000000098';
    expect(await requestInvoiceDocuments(h.services.invoices, render, async () => [])).toBe(1);
    const [doc] = await h.service.db.select().from(invoiceDocuments);
    expect(doc?.templateRef).toBeNull();
  });
});
