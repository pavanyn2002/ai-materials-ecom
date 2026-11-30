// Ops' list of registered vendors' invoicing authority (TC-08): each state in words, saying whether
// invoices in the vendor's name may be issued now, and how many wait.
import { describe, expect, it } from 'vitest';
import {
  AUTHORITY_FILTERS,
  authorityLabel,
  einvoicingLabel,
  KIND_FILTERS,
  waitingCount,
} from '../src/lib/invoicing-authority';
import { supplierLine } from '../src/lib/einvoices';

describe('the invoicing authority list', () => {
  it('says whether invoices wait, for each state', () => {
    expect(authorityLabel({ status: 'current', authorises: true })).toBe(
      'Accepted (current version)',
    );
    expect(authorityLabel({ status: 'outdated', authorises: true })).toMatch(/still counts/);
    expect(authorityLabel({ status: 'outdated', authorises: false })).toMatch(/invoices wait/);
    expect(authorityLabel({ status: 'missing', authorises: false })).toMatch(/invoices wait/);
    expect(authorityLabel({ status: 'missing', authorises: true })).toMatch(/not required/);
    // FG-06: a withdrawal, and the grace.
    expect(authorityLabel({ status: 'revoked', authorises: false })).toMatch(/Withdrawn/);
    expect(authorityLabel({ status: 'missing', authorises: true, inGrace: true })).toMatch(/grace/);
  });

  it('counts the vendors whose invoices wait, and filters by each state', () => {
    expect(
      waitingCount([
        { status: 'missing', authorises: false },
        { status: 'outdated', authorises: false },
        { status: 'outdated', authorises: true },
        { status: 'current', authorises: true },
      ]),
    ).toBe(2);
    expect(waitingCount([{ status: 'revoked', authorises: false }])).toBe(1);
    expect(AUTHORITY_FILTERS.map((f) => f.value)).toEqual([
      'missing',
      'revoked',
      'outdated',
      'current',
    ]);
    expect(KIND_FILTERS.map((f) => f.value)).toEqual(['vendor', 'seller']);
  });

  it('says each business’s band and whether its B2B documents get an IRN (FG-06)', () => {
    expect(einvoicingLabel({ band: null, applies: false })).toBe('Not declared: no IRN');
    expect(einvoicingLabel({ band: '10cr_to_20cr', applies: true })).toBe(
      '₹10–20 crore: IRN on B2B documents',
    );
    expect(einvoicingLabel({ band: 'upto_5cr', applies: false })).toBe('Up to ₹5 crore: no IRN');
  });

  it('names the supplier on a document issued in its name, and nobody on the platform’s', () => {
    const invoice = (issuerName: string | null) =>
      ({ invoice: { issuerName, issuerGstin: '29AAECK1234M1Z2' } }) as never;
    expect(supplierLine(invoice('Kaveri Building Supplies Pvt Ltd'))).toBe(
      'For Kaveri Building Supplies Pvt Ltd, GSTIN 29AAECK1234M1Z2',
    );
    expect(supplierLine(invoice(null))).toBeNull();
  });
});
