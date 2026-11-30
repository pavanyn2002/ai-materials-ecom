// Service-line licences, pure (docs/design/service-licences.md SL2-SL6; plan TC-06): when a
// licence counts, which required kinds a vendor lacks for a site, enforcement, what a vendor may
// send, and the settings' shipped values (lawyer to confirm).
import { describe, expect, it } from 'vitest';
import {
  LICENCE_KINDS,
  LICENCES_ENFORCED,
  LICENCES_REQUIRED,
  licenceDay,
  licenceInForce,
  licenceProblems,
  missingKinds,
  refusedKinds,
  SHIPPED_LICENCE_KINDS,
  type HeldLicence,
  type LicenceTerms,
} from '../src/modules/network';
import { RERA_AGENT_REGISTRATIONS, valueProblems } from '../src/modules/settings';

const KINDS = SHIPPED_LICENCE_KINDS;
const kind = (code: string) => KINDS.find((k) => k.code === code)!;
const TODAY = '2026-11-04';
const held = (over: Partial<HeldLicence> & { kind: string }): HeldLicence => ({
  stateCode: null,
  validUntil: null,
  status: 'verified',
  ...over,
});
const terms = (required: string[], enforced = true): LicenceTerms => ({
  kinds: KINDS,
  required,
  enforced,
});

describe('a licence in force (SL3)', () => {
  it('counts only once Ops verified it', () => {
    const rera = kind('rera_agent');
    expect(licenceInForce(held({ kind: 'rera_agent', status: 'verified' }), rera, TODAY)).toBe(
      true,
    );
    expect(licenceInForce(held({ kind: 'rera_agent', status: 'submitted' }), rera, TODAY)).toBe(
      false,
    );
    expect(licenceInForce(held({ kind: 'rera_agent', status: 'rejected' }), rera, TODAY)).toBe(
      false,
    );
  });

  it('counts through its last day, not after; a kind that expires needs one', () => {
    const insurance = kind('insurance');
    expect(licenceInForce(held({ kind: 'insurance', validUntil: TODAY }), insurance, TODAY)).toBe(
      true,
    );
    expect(
      licenceInForce(held({ kind: 'insurance', validUntil: '2026-11-03' }), insurance, TODAY),
    ).toBe(false);
    expect(licenceInForce(held({ kind: 'insurance' }), insurance, TODAY)).toBe(false);
    // A last day given for a kind that need not carry one is honoured too.
    expect(
      licenceInForce(held({ kind: 'psara', validUntil: '2026-01-01' }), kind('psara'), TODAY),
    ).toBe(false);
  });

  it('reads the day in IST', () => {
    expect(licenceDay(new Date('2026-11-03T18:29:59Z'))).toBe('2026-11-03');
    expect(licenceDay(new Date('2026-11-03T18:30:00Z'))).toBe('2026-11-04');
  });
});

describe('the kinds a vendor lacks (SL4)', () => {
  it('lists each required kind not covered, once, in the order required', () => {
    expect(missingKinds(terms(['psara', 'insurance', 'psara']), [], '29', TODAY)).toEqual([
      'psara',
      'insurance',
    ]);
    expect(
      missingKinds(
        terms(['psara', 'insurance']),
        [
          held({ kind: 'psara', stateCode: '29' }),
          held({ kind: 'insurance', validUntil: '2027-03-31' }),
        ],
        '29',
        TODAY,
      ),
    ).toEqual([]);
  });

  it('takes a per-state kind only in the site’s state; an unknown state takes none', () => {
    const own = [held({ kind: 'rera_agent', stateCode: '29' })];
    expect(missingKinds(terms(['rera_agent']), own, '29', TODAY)).toEqual([]);
    expect(missingKinds(terms(['rera_agent']), own, '27', TODAY)).toEqual(['rera_agent']);
    expect(missingKinds(terms(['rera_agent']), own, null, TODAY)).toEqual(['rera_agent']);
    // A vendor's own view has no site: any state's registration counts.
    expect(missingKinds(terms(['rera_agent']), own, 'any', TODAY)).toEqual([]);
  });

  it('takes a kind not held per state wherever the site is', () => {
    const own = [held({ kind: 'contractor_licence' })];
    expect(missingKinds(terms(['contractor_licence']), own, '27', TODAY)).toEqual([]);
    expect(missingKinds(terms(['contractor_licence']), own, null, TODAY)).toEqual([]);
  });

  it('ignores a required code that is not among the kinds', () => {
    expect(missingKinds(terms(['fire_noc']), [], '29', TODAY)).toEqual([]);
  });

  it('refuses nothing while enforcement is off, and nothing a service does not require', () => {
    expect(refusedKinds(terms(['rera_agent'], false), [], '29', TODAY)).toEqual([]);
    expect(refusedKinds(terms([]), [], '29', TODAY)).toEqual([]);
    expect(refusedKinds(terms(['rera_agent']), [], '29', TODAY)).toEqual(['rera_agent']);
  });
});

describe('what a vendor may send (SL6)', () => {
  const known = (code: string) => code === '29' || code === '27';
  const codes = (input: Parameters<typeof licenceProblems>[1]) =>
    licenceProblems(KINDS, input, TODAY, known).map(([code]) => code);

  it('takes a per-state kind with its state, and another kind without one', () => {
    expect(
      codes({
        kind: 'rera_agent',
        number: 'PRM/KA/RERA/1251/310/AG/180514/001234',
        stateCode: '29',
      }),
    ).toEqual([]);
    expect(codes({ kind: 'contractor_licence', number: 'CL-2026-0042' })).toEqual([]);
  });

  it('refuses an unknown kind, a missing or unknown state, and a state on a national kind', () => {
    expect(codes({ kind: 'fire_noc', number: 'X1' })).toEqual(['LICENCE_KIND_UNKNOWN']);
    expect(codes({ kind: 'psara', number: 'PSA/123' })).toEqual(['LICENCE_STATE_REQUIRED']);
    expect(codes({ kind: 'psara', number: 'PSA/123', stateCode: '99' })).toEqual([
      'LICENCE_STATE_REQUIRED',
    ]);
    expect(codes({ kind: 'contractor_licence', number: 'CL1', stateCode: '29' })).toEqual([
      'LICENCE_STATE_INVALID',
    ]);
  });

  it('needs the last day of a kind that expires, a real date, not already past', () => {
    expect(codes({ kind: 'insurance', number: 'POL 778812' })).toEqual(['LICENCE_EXPIRY_REQUIRED']);
    expect(codes({ kind: 'insurance', number: 'POL 778812', validUntil: '2027-02-30' })).toEqual([
      'LICENCE_EXPIRY_INVALID',
    ]);
    expect(codes({ kind: 'insurance', number: 'POL 778812', validUntil: '2026-11-03' })).toEqual([
      'LICENCE_EXPIRED',
    ]);
    expect(codes({ kind: 'insurance', number: 'POL 778812', validUntil: TODAY })).toEqual([]);
  });

  it('refuses a number with markup or nothing printable', () => {
    expect(codes({ kind: 'contractor_licence', number: '<b>1</b>' })).toEqual([
      'LICENCE_NUMBER_INVALID',
    ]);
    expect(codes({ kind: 'contractor_licence', number: '   ' })).toEqual([
      'LICENCE_NUMBER_INVALID',
    ]);
  });
});

describe('the settings as shipped (SL2, SL7; lawyer to confirm)', () => {
  it('ship five kinds, RERA and PSARA per state, insurance with an expiry', () => {
    expect(LICENCE_KINDS.default).toEqual(KINDS);
    expect(KINDS.filter((k) => k.perState).map((k) => k.code)).toEqual(['rera_agent', 'psara']);
    expect(KINDS.filter((k) => k.needsExpiry).map((k) => k.code)).toEqual(['insurance']);
    expect(valueProblems(LICENCE_KINDS, LICENCE_KINDS.default)).toEqual([]);
  });

  it('require nothing anywhere and enforce what is required; two people decide each', () => {
    expect(LICENCES_REQUIRED.default).toEqual([]);
    expect(LICENCES_REQUIRED.scopes).toEqual(['default', 'service']);
    expect(LICENCES_ENFORCED.default).toBe(true);
    expect(valueProblems(LICENCES_REQUIRED, ['psara', 'psara'])).toEqual(['psara appears twice']);
    for (const d of [
      LICENCE_KINDS,
      LICENCES_REQUIRED,
      LICENCES_ENFORCED,
      RERA_AGENT_REGISTRATIONS,
    ]) {
      expect([d.key, d.approval]).toEqual([d.key, 'two']);
      expect(d.help, d.key).toMatch(/Lawyer to confirm\.$/);
    }
  });

  it('show no RERA agent registration until one is recorded, one per state', () => {
    expect(RERA_AGENT_REGISTRATIONS.default).toEqual([]);
    expect(RERA_AGENT_REGISTRATIONS.public).toBe(true);
    expect(
      valueProblems(RERA_AGENT_REGISTRATIONS, [
        { state: '29', number: 'PRM/KA/RERA/1251/310/AG/180514/001234' },
      ]),
    ).toEqual([]);
    expect(
      valueProblems(RERA_AGENT_REGISTRATIONS, [
        { state: '29', number: 'A1' },
        { state: '29', number: 'A2' },
      ]),
    ).toEqual(['state 29 appears twice']);
    expect(valueProblems(RERA_AGENT_REGISTRATIONS, [{ state: 'KA', number: 'A1' }])).toEqual([
      'item 1 state is not in the format',
    ]);
  });
});
