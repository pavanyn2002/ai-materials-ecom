// A cess put in force through the API, for tests of what a levy besides GST changes
// (docs/design/adaptability.md §4.2, R3-16): `tax.levies.list` with the cess, drafted by one
// person and activated by a second, and its rate for tiles (HSN 6907…): 1% of the value plus ₹5 a
// box, both from 00:00 IST on 14 October 2026, the day after the harness's clock starts. Before
// `CESS_AFTER` nothing is priced differently; set the clock to it to price with the cess.
import { expect } from 'vitest';
import { SHIPPED_LEVIES, TAX_LEVIES, type LevyDefinition } from '../src/modules/pricing';
import type { Harness } from './harness';
import { previewDrafts } from './preview-helpers';

export const CESS_FROM = '2026-10-14T00:00:00+05:30';
/** 11:30 IST on 14 October 2026: the cess is in force. */
export const CESS_AFTER = new Date('2026-10-14T06:00:00.000Z');

export const TILE_CESS: LevyDefinition = {
  code: 'CESS_TEST',
  name: 'A cess under test',
  invoiceLabel: 'Cess',
  computation: 'ad_valorem_plus_specific',
  base: 'taxable_value',
  appliesTo: 'goods',
  ledgerKey: 'levy_payable_cess_test',
  returnColumn: 'cess',
  // LEVY-1: the most one person's rate may give it (10%, ₹100 a unit).
  maxRateBps: 1_000,
  maxSpecificPaise: 10_000,
};

const CITE = 'Notification under test, 2026';

/** Puts the cess and its tiles rate in force from `CESS_FROM` (two people, cited). */
export async function cessInForce(h: Harness): Promise<void> {
  const drafted = await h.client('staff-settings-second').POST('/admin/settings/{key}/values', {
    params: { path: { key: TAX_LEVIES.key } },
    body: { value: [...SHIPPED_LEVIES, TILE_CESS], validFrom: CESS_FROM, citation: CITE },
  });
  expect(drafted.response.status, JSON.stringify(drafted.error)).toBe(201);
  // A6: a tax change is activated after a preview of it (adaptability.md §10.2).
  await previewDrafts(h, { settings: [drafted.data!.id] });
  const activated = await h
    .client('staff-tax-second')
    .POST('/admin/settings/values/{id}/activate', { params: { path: { id: drafted.data!.id } } });
  expect(activated.response.status, JSON.stringify(activated.error)).toBe(200);
  const rate = await h.client('staff-settings-second').POST('/admin/pricing/levy-rates', {
    body: {
      levyCode: TILE_CESS.code,
      code: '6907',
      rateBps: 100,
      specificPaise: '500',
      uqc: 'BOX',
      // The rate's route takes an instant in UTC (Z), as levies.test.ts sends it.
      effectiveFrom: new Date(CESS_FROM).toISOString(),
      citation: CITE,
    } as never,
  });
  expect(rate.response.status, JSON.stringify(rate.error)).toBe(201);
}
