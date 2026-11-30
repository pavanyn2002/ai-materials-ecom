// Network rules without a database (docs/design/network.md I2–I4) and the mock provider's
// documented behaviour (§6).
import { describe, expect, it } from 'vitest';
import {
  applicationProblems,
  backgroundReasons,
  disclosureMissing,
  financialYear,
  ineligibleReasons,
  verificationReasons,
  type Application,
  type CheckState,
  formatAddress,
  mockVerificationProvider,
  R1_TRADES,
  shownAddress,
  tradesFor,
  type TradeBook,
} from '../src/modules/network';

/** The trades as migration 0067 seeds them. */
const R1_BOOK: TradeBook = new Map(
  Object.entries(R1_TRADES).map(([code, t]) => [
    code,
    { houseKeeping: t.houseKeeping, status: 'active' as const },
  ]),
);

const vendor: Application = {
  kind: 'vendor',
  legalName: 'Ravi Kumar',
  businessType: 'proprietorship',
  pan: 'ABCPE1234F',
  gstClassification: 'registered',
  gstin: '29ABCPE1234F1Z5',
  turnoverDeclaredFy: null,
  suppliesMaterials: true,
  trades: ['civil', 'tiling'],
  servicePincodes: ['560008', '560038'],
  maxConcurrentJobs: 3,
  registeredAddress: null,
  carePhone: null,
  careEmail: null,
  udyamNumber: null,
  profession: null,
};

const unregistered: Application = {
  ...vendor,
  gstClassification: 'unregistered',
  gstin: null,
  turnoverDeclaredFy: '2026-27',
  suppliesMaterials: false,
  trades: ['plumbing'],
};

const fields = (a: Application) => applicationProblems(a, R1_BOOK).map((p) => p.field);

describe('trades as data (services-and-pages.md S1, S2)', () => {
  const book: TradeBook = new Map([
    ...R1_BOOK,
    ['solar', { houseKeeping: false, status: 'active' }],
    ['landscaping', { houseKeeping: true, status: 'active' }],
    ['stonework', { houseKeeping: true, status: 'archived' }],
  ]);

  it('takes a trade Ops added, and refuses one nobody added', () => {
    expect(applicationProblems({ ...vendor, trades: ['solar'] }, book)).toEqual([]);
    expect(fields({ ...vendor, trades: ['drone_survey'] })).toContain('trades');
  });

  it('keeps an unregistered vendor to house-keeping trades, whoever added them', () => {
    const fieldsIn = (trades: string[]) =>
      applicationProblems({ ...unregistered, trades }, book).map((p) => p.field);
    expect(fieldsIn(['landscaping'])).toEqual([]);
    expect(fieldsIn(['solar'])).toContain('trades');
  });

  it('offers an archived trade only to a party that has it already', () => {
    expect(tradesFor(book, []).has('stonework')).toBe(false);
    expect(tradesFor(book, ['stonework']).has('stonework')).toBe(true);
    expect(tradesFor(book, []).has('solar')).toBe(true);
  });
});

describe('applications (I3, I4)', () => {
  it('accept a complete registered vendor and a labour-only unregistered one', () => {
    expect(applicationProblems(vendor, R1_BOOK)).toEqual([]);
    expect(applicationProblems(unregistered, R1_BOOK)).toEqual([]);
  });

  it('match the PAN holder type to the business type and the GSTIN to the PAN', () => {
    expect(fields({ ...vendor, businessType: 'private_limited' })).toEqual(['pan']);
    expect(fields({ ...vendor, businessType: 'private_limited', pan: 'AAACB1234C' })).toEqual([
      'gstin',
    ]);
    expect(fields({ ...vendor, gstin: '29ZZZPE1234F1Z5' })).toEqual(['gstin']);
    expect(fields({ ...vendor, gstin: null })).toEqual(['gstin']);
    expect(fields({ ...vendor, businessType: 'society', pan: 'AAAAS1234Q', gstin: null })).toEqual([
      'gstin',
    ]);
  });

  it('keep unregistered parties to labour-only house-keeping vendors with a declaration', () => {
    expect(
      fields({
        ...unregistered,
        gstin: '29ABCPE1234F1Z5',
        suppliesMaterials: true,
        turnoverDeclaredFy: null,
        trades: ['civil', 'plumbing'],
      }),
    ).toEqual(['gstin', 'suppliesMaterials', 'turnoverDeclaration', 'trades']);
    expect(
      fields({
        ...unregistered,
        kind: 'seller',
        trades: [],
        servicePincodes: [],
        maxConcurrentJobs: null,
      }),
    ).toEqual(['gstClassification']);
  });

  it('need trades, areas and capacity from vendors, and none from sellers', () => {
    expect(
      fields({ ...vendor, trades: ['roofing'], servicePincodes: ['12345'], maxConcurrentJobs: 0 }),
    ).toEqual(['trades', 'servicePincodes', 'maxConcurrentJobs']);
    expect(fields({ ...vendor, trades: [], servicePincodes: [], maxConcurrentJobs: null })).toEqual(
      ['trades', 'servicePincodes', 'maxConcurrentJobs'],
    );
    expect(fields({ ...vendor, kind: 'seller' })).toEqual(['trades']);
  });

  it('keep the registered address in the GSTIN’s state, with a pincode (C8)', () => {
    const address = {
      line1: '12 MG Road',
      line2: null,
      city: 'Bengaluru',
      state: 'KA',
      pincode: '560001',
    };
    expect(fields({ ...vendor, registeredAddress: address })).toEqual([]);
    expect(fields({ ...vendor, registeredAddress: { ...address, state: 'MH' } })).toEqual([
      'registeredAddress',
    ]);
    expect(fields({ ...vendor, registeredAddress: { ...address, state: 'XX' } })).toEqual([
      'registeredAddress',
    ]);
    expect(fields({ ...vendor, registeredAddress: { ...address, pincode: '06001' } })).toEqual([
      'registeredAddress',
    ]);
    // Invoices print it on one line of at most 400 characters (Payments' limit).
    const long = { ...address, line1: 'a'.repeat(200), line2: 'b'.repeat(180) };
    expect(fields({ ...vendor, registeredAddress: long })).toEqual(['registeredAddress']);
    expect(formatAddress({ ...address, line2: 'Ashok Nagar', state: 'ka' })).toBe(
      '12 MG Road, Ashok Nagar, Bengaluru, KA 560001',
    );
  });

  it('take a trade buyer with a profession, registered or not, without trades (T5)', () => {
    const designer: Application = {
      ...vendor,
      kind: 'trade_buyer',
      suppliesMaterials: false,
      trades: [],
      servicePincodes: [],
      maxConcurrentJobs: null,
      profession: 'interior_designer',
    };
    expect(fields(designer)).toEqual([]);
    // An unregistered business buys at its tier, invoiced without a GSTIN, with no declaration.
    const unregisteredDesigner = { ...designer, gstClassification: 'unregistered' as const };
    expect(fields({ ...unregisteredDesigner, gstin: null })).toEqual([]);
    expect(fields(unregisteredDesigner)).toEqual(['gstin']);
    expect(fields({ ...designer, profession: null })).toEqual(['profession']);
    expect(fields({ ...designer, trades: ['civil'] })).toEqual(['trades']);
    expect(fields({ ...designer, suppliesMaterials: true })).toEqual(['suppliesMaterials']);
    expect(fields({ ...vendor, profession: 'architect' })).toEqual(['profession']);
  });
});

describe('what a party discloses (consumer-protection-2026.md CP1-CP3)', () => {
  it('takes a care phone, email and Udyam number in their formats, or none', () => {
    const disclosed = {
      ...unregistered,
      carePhone: '+91 80 4000-1234',
      careEmail: 'care@suresh.example',
      udyamNumber: 'UDYAM-KA-01-0012345',
    };
    expect(fields(disclosed)).toEqual([]);
    expect(fields({ ...disclosed, carePhone: '12345' })).toEqual(['carePhone']);
    expect(fields({ ...disclosed, carePhone: '080 4000 1234 ext 5' })).toEqual(['carePhone']);
    expect(fields({ ...disclosed, careEmail: 'care at suresh' })).toEqual(['careEmail']);
    expect(fields({ ...disclosed, careEmail: `${'a'.repeat(195)}@x.example` })).toEqual([
      'careEmail',
    ]);
    expect(fields({ ...disclosed, udyamNumber: 'UDYAM-KA-1-0012345' })).toEqual(['udyamNumber']);
    expect(fields({ ...disclosed, udyamNumber: 'udyam-ka-01-0012345' })).toEqual(['udyamNumber']);
  });

  it('asks nothing more to submit while the setting is off', () => {
    expect(disclosureMissing(unregistered, false)).toEqual([]);
    expect(disclosureMissing(vendor, false)).toEqual([]);
  });

  it('with the setting on, wants a care phone or email, and an unregistered vendor’s address', () => {
    expect(disclosureMissing(vendor, true)).toEqual(['careContact']);
    expect(disclosureMissing({ ...vendor, careEmail: 'care@ravi.example' }, true)).toEqual([]);
    expect(disclosureMissing(unregistered, true)).toEqual(['careContact', 'registeredAddress']);
    const address = {
      line1: '3 Temple Street',
      line2: null,
      city: 'Bengaluru',
      state: 'KA',
      pincode: '560038',
    };
    const given = { ...unregistered, carePhone: '9876543210', registeredAddress: address };
    expect(disclosureMissing(given, true)).toEqual([]);
    // A trade buyer sells nothing to consumers.
    expect(disclosureMissing({ ...vendor, kind: 'trade_buyer' }, true)).toEqual([]);
  });

  it('shows an unregistered vendor’s address in full or by locality, a registered one in full', () => {
    const registeredAddress = {
      line1: '12 3rd Cross',
      line2: 'HAL 2nd Stage',
      city: 'Bengaluru',
      state: 'ka',
      pincode: '560008',
    };
    const full = '12 3rd Cross, HAL 2nd Stage, Bengaluru, KA 560008';
    expect(shownAddress({ ...unregistered, registeredAddress }, 'full')).toBe(full);
    expect(shownAddress({ ...unregistered, registeredAddress }, 'locality')).toBe(
      'Bengaluru, KA 560008',
    );
    expect(shownAddress({ ...vendor, registeredAddress }, 'locality')).toBe(full);
    expect(shownAddress(unregistered, 'full')).toBeNull();
  });
});

describe('financial years', () => {
  it('turn over at midnight IST on 1 April', () => {
    expect(financialYear(new Date('2026-03-31T18:29:59.000Z'))).toBe('2025-26');
    expect(financialYear(new Date('2026-03-31T18:30:00.000Z'))).toBe('2026-27');
    expect(financialYear(new Date('2027-01-15T00:00:00.000Z'))).toBe('2026-27');
    expect(financialYear(new Date('2099-12-01T00:00:00.000Z'))).toBe('2099-00');
  });
});

describe('eligibility (I2)', () => {
  const now = new Date('2026-10-14T06:00:00.000Z');
  const later = new Date('2027-06-01T00:00:00.000Z');
  const check = (overrides: Partial<CheckState>): CheckState => ({
    status: 'clear',
    reviewOutcome: null,
    completedAt: now,
    validUntil: later,
    ...overrides,
  });

  it('lets the newest completed check decide', () => {
    expect(backgroundReasons([], now)).toEqual(['background_check_missing']);
    expect(backgroundReasons([check({ status: 'pending', completedAt: null })], now)).toEqual([
      'background_check_missing',
    ]);
    expect(backgroundReasons([check({})], now)).toEqual([]);
    expect(backgroundReasons([check({ status: 'adverse' })], now)).toEqual([
      'background_check_adverse',
    ]);
    expect(backgroundReasons([check({ status: 'adverse', reviewOutcome: 'upheld' })], now)).toEqual(
      ['background_check_adverse'],
    );
    expect(
      backgroundReasons([check({ status: 'adverse', reviewOutcome: 'cleared' })], now),
    ).toEqual([]);
    expect(backgroundReasons([check({ validUntil: now })], now)).toEqual([
      'background_check_expired',
    ]);
    // A new adverse result blocks even while an older clear check is in date.
    expect(backgroundReasons([check({ status: 'adverse' }), check({})], now)).toEqual([
      'background_check_adverse',
    ]);
    // A re-check still running leaves the current one in force.
    expect(backgroundReasons([check({ status: 'pending' }), check({})], now)).toEqual([]);
  });

  it('lists every reason, and none once verified with a valid check', () => {
    const party = {
      kind: 'vendor' as const,
      status: 'in_review',
      gstClassification: 'unregistered' as const,
      turnoverDeclaredFy: '2025-26',
      payoutStatus: 'none',
    };
    expect(ineligibleReasons(party, [], now)).toEqual([
      'not_verified',
      'background_check_missing',
      'turnover_declaration_due',
      'payout_not_active',
    ]);
    // Verification itself does not wait for the payout account, which opens after it.
    expect(verificationReasons(party, [], now)).toEqual([
      'background_check_missing',
      'turnover_declaration_due',
    ]);
    expect(
      ineligibleReasons(
        { ...party, status: 'verified', turnoverDeclaredFy: '2026-27', payoutStatus: 'activated' },
        [check({})],
        now,
      ),
    ).toEqual([]);
    const seller = { ...party, kind: 'seller' as const, gstClassification: 'registered' as const };
    expect(
      ineligibleReasons({ ...seller, status: 'verified', payoutStatus: 'activated' }, [], now),
    ).toEqual([]);
  });

  it('ask a trade buyer for no declaration or payout account, only verification', () => {
    const buyer = {
      kind: 'trade_buyer' as const,
      status: 'in_review',
      gstClassification: 'unregistered' as const,
      turnoverDeclaredFy: null,
      payoutStatus: 'none',
    };
    expect(verificationReasons(buyer, [], now)).toEqual([]);
    expect(ineligibleReasons(buyer, [], now)).toEqual(['not_verified']);
    expect(ineligibleReasons({ ...buyer, status: 'verified' }, [], now)).toEqual([]);
  });

  it('block verifying, and work, while the payout account carries old business details', () => {
    const seller = {
      kind: 'seller' as const,
      status: 'in_review',
      gstClassification: 'registered' as const,
      turnoverDeclaredFy: null,
      payoutStatus: 'outdated',
    };
    expect(verificationReasons(seller, [], now)).toEqual(['payout_outdated']);
    expect(ineligibleReasons(seller, [], now)).toEqual(['not_verified', 'payout_outdated']);
  });
});

describe('the mock provider', () => {
  it('follows its documented rules and can be taken down', async () => {
    const mock = mockVerificationProvider();
    expect(await mock.verifyPan('ABCPE1234F', 'x')).toEqual({ valid: true, nameMatch: true });
    expect((await mock.verifyPan('ABCPE0000F', 'x')).valid).toBe(false);
    expect(await mock.verifyPan('ABCPE1234F', 'A Mismatch Name')).toEqual({
      valid: true,
      nameMatch: false,
    });
    expect(await mock.verifyGstin('29ABCPE1234F1Z5')).toEqual({
      status: 'active',
      stateCode: '29',
    });
    expect((await mock.verifyGstin('29ABCPE9999F1Z5')).status).toBe('inactive');
    expect((await mock.verifyGstin('29ABCPE0000F1Z5')).status).toBe('not_found');
    const subject = {
      fullName: 'An Adverse Person',
      dateOfBirth: '1990-01-01',
      address: '1 Test Road, Bengaluru',
      idType: 'pan' as const,
      idNumber: 'ABCPE1234F',
    };
    const consent = { noticeVersion: 'v', consentedAt: new Date() };
    const { providerRef } = await mock.startBackgroundCheck({ checkId: 'bgc_1', subject, consent });
    expect((await mock.backgroundCheckResult(providerRef)).status).toBe('adverse');
    mock.down = true;
    await expect(mock.verifyPan('ABCPE1234F', 'x')).rejects.toThrow(/unavailable/);
  });
});
