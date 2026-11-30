// Ops search (ops-operations.md §4.4): what a query is, where an id goes, what each staff member
// may see, and the rows each section shows.
import { describe, expect, it } from 'vitest';
import type { ProductSummary } from '../src/lib/catalogue';
import type { OpsParty } from '../src/lib/network';
import {
  classify,
  idPage,
  orderResult,
  orgResult,
  partyResult,
  permitted,
  productResult,
  projectResult,
  quickJobResult,
  sectionsFor,
  statusWords,
  userResult,
  type OpsOrderSummary,
  type OpsProject,
  type OpsQuickJob,
} from '../src/lib/search';

const ULID = '01JZ0000000000000000000000';

describe('classify', () => {
  it('needs two characters', () => {
    expect(classify('')).toEqual({ kind: 'short' });
    expect(classify('  a  ')).toEqual({ kind: 'short' });
    expect(classify('ab')).toEqual({ kind: 'text', text: 'ab' });
  });

  it('reads ids with a known prefix, in any case, with spaces around', () => {
    for (const prefix of ['usr', 'org', 'prj', 'qjb', 'mto', 'prd'] as const) {
      expect(classify(` ${prefix}_${ULID} `), prefix).toEqual({
        kind: 'id',
        prefix,
        id: `${prefix}_${ULID}`,
      });
    }
    expect(classify(`PRJ_${ULID.toLowerCase()}`)).toEqual({
      kind: 'id',
      prefix: 'prj',
      id: `prj_${ULID}`,
    });
  });

  it('searches unknown prefixes and malformed ids as text', () => {
    expect(classify(`rev_${ULID}`).kind).toBe('text');
    expect(classify('prj_123').kind).toBe('text');
    expect(classify(`prj_${ULID}0`).kind).toBe('text');
  });

  it('reads Indian mobiles with or without +91, spaces or hyphens', () => {
    const phone = { kind: 'phone', phone: '+919900000001' };
    for (const raw of [
      '9900000001',
      '+919900000001',
      '+91 99000 00001',
      '91-9900-000001',
      '09900000001',
      '(+91) 99000-00001',
    ]) {
      expect(classify(raw), raw).toEqual(phone);
    }
  });

  it('does not take other numbers for mobiles', () => {
    expect(classify('5900000001').kind).toBe('text'); // mobiles start 6 to 9
    expect(classify('990000000').kind).toBe('text'); // nine digits
    expect(classify('+1 415 555 0100').kind).toBe('text');
    expect(classify('29ABCDE1234F1Z5')).toEqual({ kind: 'text', text: '29ABCDE1234F1Z5' });
  });

  it('reads emails, lower-cased', () => {
    expect(classify(' Priya@Example.IN ')).toEqual({ kind: 'email', email: 'priya@example.in' });
    expect(classify('priya@localhost').kind).toBe('text');
    expect(classify('a @b.in').kind).toBe('text');
  });

  it('cuts text to what the list routes take', () => {
    const q = classify('x'.repeat(150));
    expect(q.kind === 'text' && q.text.length).toBe(100);
  });
});

describe('idPage', () => {
  it('opens the ids that have their own page', () => {
    expect(idPage('prj', 'prj_1')).toBe('/projects/prj_1');
    expect(idPage('mto', 'mto_1')).toBe('/queues/materials-orders/mto_1');
    // Products open their catalogue page (marketplace-operations.md §4).
    expect(idPage('prd', 'prd_1')).toBe('/catalogue/products/prd_1');
    for (const prefix of ['usr', 'org', 'qjb'] as const) expect(idPage(prefix, 'x')).toBeNull();
  });
});

describe('sections and permissions', () => {
  it('asks the modules each query needs', () => {
    expect(sectionsFor({ kind: 'short' })).toEqual([]);
    expect(sectionsFor({ kind: 'text', text: 'sharma' })).toEqual(['orgs', 'parties', 'products']);
    const person = ['people', 'projects', 'quickJobs', 'orders'];
    expect(sectionsFor({ kind: 'phone', phone: '+919900000001' })).toEqual(person);
    expect(sectionsFor({ kind: 'email', email: 'a@b.in' })).toEqual(person);
    expect(sectionsFor({ kind: 'id', prefix: 'usr', id: 'usr_1' })).toEqual(person);
    expect(sectionsFor({ kind: 'id', prefix: 'org', id: 'org_1' })).toEqual(['orgs']);
    expect(sectionsFor({ kind: 'id', prefix: 'qjb', id: 'qjb_1' })).toEqual(['quickJobs']);
    expect(sectionsFor({ kind: 'id', prefix: 'prj', id: 'prj_1' })).toEqual([]);
  });

  it('shows only what the staff member may read, and names the rest', () => {
    const { shown, hidden } = permitted(
      ['people', 'projects', 'quickJobs', 'orders'],
      ['users:read', 'commerce:read'],
    );
    expect(shown).toEqual(['people', 'orders']);
    expect(hidden).toEqual(['Projects (needs projects:read)', 'Quick jobs (needs projects:read)']);
  });

  it('searches products only for staff who read the catalogue', () => {
    const text = sectionsFor({ kind: 'text', text: 'JQ-BM-01' });
    expect(permitted(text, ['catalogue:read']).shown).toEqual(['products']);
    expect(permitted(text, ['orgs:read']).hidden).toContain('Products (needs catalogue:read)');
  });
});

describe('rows', () => {
  it('words statuses', () => {
    expect(statusWords('pending_payment')).toBe('Pending payment');
    expect(statusWords('')).toBe('');
  });

  it('maps a person, linked to their account page', () => {
    expect(
      userResult({
        id: 'usr_1',
        displayName: null,
        status: 'active',
        createdAt: '2026-10-01T06:30:00Z',
      }),
    ).toMatchObject({
      id: 'usr_1',
      href: '/people/usr_1',
      title: 'No name yet',
      status: 'Active',
    });
  });

  it('links vendor and seller organisations only for staff who read the network', () => {
    const org = (kind: string) => ({
      id: 'org_1',
      kind,
      displayName: 'Shree Cements',
      status: 'active',
      createdAt: '2026-10-01T06:30:00Z',
    });
    expect(orgResult(org('seller'), true).href).toBe('/queues/network/org_1');
    expect(orgResult(org('seller'), false).href).toBeNull();
    expect(orgResult(org('household'), true)).toMatchObject({ href: null, detail: 'Household' });
  });

  it('maps a party', () => {
    const party = {
      orgId: 'org_1',
      kind: 'seller',
      status: 'verified',
      legalName: 'Shree Cements',
      gstin: null,
      updatedAt: '2026-10-01T06:30:00Z',
    } as OpsParty;
    expect(partyResult(party)).toMatchObject({
      href: '/queues/network/org_1',
      detail: 'Seller · Unregistered',
      status: 'Verified',
    });
  });

  it('maps a project, shortening a long scope', () => {
    const project = {
      id: 'prj_1',
      serviceCode: 'kitchen',
      city: 'Bengaluru',
      pincode: '560001',
      status: 'quoting',
      createdAt: '2026-10-01T06:30:00Z',
      request: { scope: `Redo the  kitchen\n${'x'.repeat(120)}` },
    } as unknown as OpsProject;
    const row = projectResult(project);
    expect(row).toMatchObject({ href: '/projects/prj_1', detail: 'kitchen · Bengaluru 560001' });
    expect(row.title.startsWith('Redo the kitchen x')).toBe(true);
    expect(row.title).toHaveLength(80);
  });

  it('maps a quick job and a materials order', () => {
    const job = {
      id: 'qjb_1',
      status: 'assigned',
      packageName: 'Fan installation',
      quantity: '2',
      unit: 'fans',
      startsAt: '2026-10-20T04:30:00Z',
      city: 'Bengaluru',
      pincode: '560001',
      vendor: null,
      money: { totalPaise: '120000' },
    } as unknown as OpsQuickJob;
    expect(quickJobResult(job)).toMatchObject({
      href: '/queues/quick-jobs',
      title: 'Fan installation · 2 fans',
      detail: 'No vendor yet · Bengaluru 560001 · ₹1,200.00',
      status: 'Assigned',
    });
    const order = {
      id: 'mto_1',
      status: 'paid',
      seller: { orgId: 'org_1', name: 'Shree Cements' },
      lines: [{}],
      city: 'Bengaluru',
      pincode: '560001',
      money: { amountPaise: '5000000' },
      createdAt: '2026-10-01T06:30:00Z',
    } as unknown as OpsOrderSummary;
    expect(orderResult(order)).toMatchObject({
      href: '/queues/materials-orders/mto_1',
      detail: '1 line · Bengaluru 560001 · ₹50,000.00',
    });
  });

  it('maps a product, linking to its catalogue page', () => {
    const product = {
      id: 'prd_1',
      title: 'Basin mixer',
      brand: '',
      status: 'draft',
      skus: ['JQ-BM-01', 'JQ-BM-02', 'JQ-BM-03', 'JQ-BM-04'],
      updatedAt: '2026-10-01T06:30:00Z',
    } as ProductSummary;
    expect(productResult(product)).toMatchObject({
      href: '/catalogue/products/prd_1',
      title: 'Basin mixer',
      detail: 'No brand · JQ-BM-01, JQ-BM-02, JQ-BM-03 and 1 more',
      status: 'Draft',
    });
    expect(productResult({ ...product, brand: 'Jaquar', skus: [] }).detail).toBe(
      'Jaquar · No active variants',
    );
  });
});
