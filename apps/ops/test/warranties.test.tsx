// Warranties in Ops (docs/design/warranties.md §2, §4): the terms read from a form, both or
// neither, and a customer's warranties beside their ticket, read-only.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CustomerWarrantiesCard, type StaffWarranty } from '../src/components/customer-warranties';
import { readWarrantyTerms } from '../src/lib/warranty-terms';

const warranty = (over: Partial<StaffWarranty> = {}): StaffWarranty => ({
  id: 'wty_01M4T000000000000000000001',
  kind: 'product',
  sourceKind: 'order_line',
  sourceId: 'mto_01M4T000000000000000000001',
  lineNo: 1,
  productId: 'prd_01M4T000000000000000000001',
  serviceCode: null,
  title: 'Grey floor tile',
  months: 12,
  terms: 'Cracks.',
  startsOn: '2026-10-16',
  endsOn: '2027-10-15',
  status: 'active',
  voidReason: null,
  covered: true,
  documentCount: 0,
  createdAt: '2026-10-15T20:00:00.000Z',
  customerId: 'usr_01M4T000000000000000000001',
  partyOrgId: 'org_01M4T000000000000000000001',
  addressId: 'adr_01M4T000000000000000000001',
  voidNote: null,
  remindedAt: null,
  version: 1,
  updatedAt: '2026-10-15T20:00:00.000Z',
  ...over,
});

describe('warranty terms from a form', () => {
  it('takes both or neither, within core-api’s bounds', () => {
    expect(readWarrantyTerms({ months: ' ', terms: '' })).toEqual({
      ok: true,
      body: { warrantyMonths: null, warrantyTerms: null },
    });
    expect(readWarrantyTerms({ months: '24', terms: ' Two years ' })).toEqual({
      ok: true,
      body: { warrantyMonths: 24, warrantyTerms: 'Two years' },
    });
    expect(readWarrantyTerms({ months: '', terms: 'x' })).toEqual({
      ok: false,
      error: 'warranty_terms',
    });
    expect(readWarrantyTerms({ months: '0', terms: 'x' })).toEqual({
      ok: false,
      error: 'warranty_months',
    });
    expect(readWarrantyTerms({ months: '2.5', terms: 'x' })).toEqual({
      ok: false,
      error: 'warranty_months',
    });
  });
});

describe('a customer’s warranties beside a ticket', () => {
  it('lists the latest with their state and dates, and says when none loaded', () => {
    const html = renderToStaticMarkup(
      <CustomerWarrantiesCard
        warranties={[warranty(), warranty({ id: 'wty_2', status: 'expired', title: 'Tiling' })]}
        latest={1}
      />,
    );
    expect(html).toContain('Grey floor tile');
    expect(html).toContain('2026-10-16 to 2027-10-15');
    expect(html).toContain('and 1 more.');
    expect(html).not.toContain('Tiling');
    expect(renderToStaticMarkup(<CustomerWarrantiesCard warranties={null} />)).toContain(
      'did not load',
    );
    expect(renderToStaticMarkup(<CustomerWarrantiesCard warranties={[]} />)).toContain(
      'None registered.',
    );
  });
});
