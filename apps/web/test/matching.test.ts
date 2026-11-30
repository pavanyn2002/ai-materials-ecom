// A business's order matched with its invoices and receipts on the web (docs/design/invoice-
// matching.md §6; plan TD-15): every state, remedy, finding and document state has its words
// in English, Hindi and Kannada, a finding's figures show as rupees or a rate, the page's own
// refusals have words, and an override is read from its form only as core-api takes it.
import { describe, expect, it } from 'vitest';
import { accountMatching } from '../src/i18n/messages/account-matching';
import {
  FINDING_KEYS,
  findingValues,
  MATCHING_ERROR_KEYS,
  matchingHref,
  matchingNotice,
  readOverride,
  REMEDY_KEYS,
  SET_KEYS,
  STATUS_KEYS,
  type MatchFindingView,
} from '../src/lib/account/matching';

const LANGUAGES = ['en', 'hi', 'kn'] as const;
const ORG = 'org_01M4T0000000000000000000T1';
const ORDER = 'mto_01M4T0000000000000000000A1';

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

describe('the match’s words (M3, M10)', () => {
  it('has a message for every state, remedy, finding, set and refusal in each language', () => {
    const keys = [
      ...Object.values(STATUS_KEYS),
      ...Object.values(REMEDY_KEYS).filter((k): k is NonNullable<typeof k> => k !== null),
      ...Object.values(FINDING_KEYS),
      ...Object.values(SET_KEYS),
      ...Object.values(MATCHING_ERROR_KEYS),
      'stateDraft',
      'stateConfirmed',
      'stateWithdrawn',
      'overridden',
      'matchingLink',
    ] as const;
    for (const key of keys) {
      for (const language of LANGUAGES) {
        expect(accountMatching[language][key], `${language} ${key}`).toBeTruthy();
      }
    }
    expect(Object.keys(FINDING_KEYS)).toHaveLength(8);
    expect(REMEDY_KEYS.none).toBeNull();
  });

  it('says a held payout and a refund investigation apart', () => {
    expect(accountMatching.en.remedyHold).toContain('payout is held');
    expect(accountMatching.en.remedyRefund).toContain('refund');
  });
});

describe('a finding’s figures', () => {
  const finding = (over: Partial<MatchFindingView>): MatchFindingView => ({
    key: 'price:sdc_1:1',
    code: 'price',
    set: 'supplier',
    lineNo: 1,
    documentId: 'sdc_1',
    unit: 'paise',
    expected: '2975000',
    actual: '2975170',
    difference: '170',
    tolerance: '100',
    otherOrderIds: [],
    fingerprint: 'ab',
    firstSeen: '2026-11-17T06:00:00.000Z',
    blocks: true,
    overridden: null,
    ...over,
  });
  const rupees = (paise: string) => `₹${Number(paise) / 100}`;

  it('shows money as rupees, a rate in per cent, and units as they are', () => {
    expect(findingValues(finding({}), rupees)).toEqual({
      line: '1',
      expected: '₹29750',
      actual: '₹29751.7',
      tolerance: '₹1',
    });
    expect(
      findingValues(
        finding({ unit: 'bps', expected: '1800', actual: '1200', tolerance: '0' }),
        rupees,
      ),
    ).toMatchObject({
      expected: '18%',
      actual: '12%',
    });
    expect(
      findingValues(
        finding({ unit: 'units', expected: '90', actual: '100', tolerance: '0' }),
        rupees,
      ),
    ).toMatchObject({
      expected: '90',
      actual: '100',
    });
  });
});

describe('the page’s address and the override’s form (M11)', () => {
  it('links to a business’s order and reads only its own notice', () => {
    expect(matchingHref(ORG, ORDER)).toBe(`/account/purchases/matching/${ORDER}?for=${ORG}`);
    expect(matchingNotice('overridden')).toBe('overridden');
    expect(matchingNotice('anything')).toBeNull();
  });

  it('takes the finding, its figures and a reason, and nothing less', () => {
    const good = {
      orgId: ORG,
      orderId: ORDER,
      findingKey: 'qty_over_received:issued:1',
      fingerprint: 'ab12',
      reason: 'Short by one, agreed with the supplier.',
    };
    expect(readOverride(form(good))).toEqual(good);
    expect(readOverride(form({ ...good, reason: 'no' }))).toBeNull();
    expect(readOverride(form({ ...good, fingerprint: 'XYZ' }))).toBeNull();
    expect(readOverride(form({ ...good, orderId: 'mto_bad' }))).toBeNull();
  });
});
