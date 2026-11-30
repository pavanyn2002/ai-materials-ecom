// E-invoicing's settings (docs/design/adaptability.md §4.4, R3-18), pure: the shipped values apply
// nowhere and fit the registry; while a registration e-invoices, the platform's registered
// address must have its PIN code (the IRP's `SellerDtls.Pin`), checked as a group with
// `tax.einvoice.applicable_from` whichever of the two is drafted.
import { describe, expect, it } from 'vitest';
import { SETTING_DEFINITIONS, SETTING_GROUPS } from '../src/app';
import {
  EINVOICE_APPLICABLE_FROM,
  EINVOICE_DOCUMENT_KINDS,
  EINVOICE_SCHEMA_VERSION,
  einvoiceAddressProblems,
  einvoiceSettingGroups,
} from '../src/modules/pricing';
import { groupProblems, valueProblems } from '../src/modules/settings';

describe('e-invoicing settings', () => {
  it('ship applying nowhere, and fit the registry and its groups', () => {
    expect(EINVOICE_APPLICABLE_FROM.default).toBe('none');
    expect(EINVOICE_SCHEMA_VERSION.default).toBe('1.1');
    expect(EINVOICE_DOCUMENT_KINDS.default).toEqual([
      'commission',
      'platform_fee',
      'service_9_5',
      'subscription',
      'credit_note',
      'debit_note',
    ]);
    expect(SETTING_DEFINITIONS.map((d) => d.key)).toEqual(
      expect.arrayContaining([
        'tax.einvoice.applicable_from',
        'tax.einvoice.document_kinds',
        'tax.einvoice.schema_version',
      ]),
    );
    expect(SETTING_GROUPS).toEqual(expect.arrayContaining(einvoiceSettingGroups));
    expect(groupProblems(SETTING_GROUPS, SETTING_DEFINITIONS)).toEqual([]);
  });

  it('take an IST day or none, and only the kinds and schema versions Payments knows', () => {
    expect(valueProblems(EINVOICE_APPLICABLE_FROM, '2026-10-01')).toEqual([]);
    expect(valueProblems(EINVOICE_APPLICABLE_FROM, '01/10/2026')).not.toEqual([]);
    expect(valueProblems(EINVOICE_APPLICABLE_FROM, '2026-13-01')).not.toEqual([]);
    expect(valueProblems(EINVOICE_DOCUMENT_KINDS, ['commission', 'supply'])).not.toEqual([]);
    expect(valueProblems(EINVOICE_SCHEMA_VERSION, '2.0')).not.toEqual([]);
  });

  it('refuse a registered address without a PIN code while e-invoicing applies', () => {
    const [group] = einvoiceSettingGroups;
    const check = (address: string, from: string) =>
      group!.check({ 'brand.legal.address': address, 'tax.einvoice.applicable_from': from });
    // The shipped address has none, and is fine while e-invoicing applies nowhere.
    expect(check('Bengaluru, Karnataka, India', 'none')).toEqual([]);
    expect(check('12 MG Road, Bengaluru 560001, Karnataka', '2026-10-01')).toEqual([]);
    expect(check('Bengaluru, Karnataka, India', '2026-10-01')).toEqual([
      'brand.legal.address has no six-digit PIN code, which e-invoicing needs from 2026-10-01 (tax.einvoice.applicable_from): add the PIN code to the registered address first',
    ]);
    // A number of another length is not a PIN code.
    expect(einvoiceAddressProblems('Plot 1234567, Bengaluru', '2026-10-01')).toHaveLength(1);
  });
});
