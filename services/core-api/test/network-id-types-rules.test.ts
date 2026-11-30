// The ID a background check takes (docs/design/network.md I1a; plan TC-04), pure: never a
// full Aadhaar number, whatever type it is given as; Aadhaar only masked, sent as its last four
// digits; only the types the setting allows, at least one of them.
import { AppError } from '@platform/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkedIdNumber, ID_TYPES, ID_TYPES_ALLOWED, type IdType } from '../src/modules/network';
import { valueProblems, type SettingsReader } from '../src/modules/settings';

const allowing = (types: readonly IdType[] = ID_TYPES): SettingsReader =>
  ({
    at: (() => types) as unknown as SettingsReader['at'],
    ref: (() => ({
      key: ID_TYPES_ALLOWED.key,
      rowId: null,
      value: types,
    })) as SettingsReader['ref'],
  }) as SettingsReader;

const codeOf = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    if (error instanceof AppError) return error.code;
    throw error;
  }
  return null;
};

describe('a masked Aadhaar', () => {
  it('is taken in any grouping and sent as eight X’s and its last four digits', () => {
    for (const given of ['XXXX XXXX 1234', 'xxxx-xxxx-1234', '********1234', 'XXXXXXXX1234']) {
      expect(checkedIdNumber(allowing(), 'aadhaar_masked', given)).toBe('XXXXXXXX1234');
      expect(checkedIdNumber(allowing(), 'aadhaar_offline', given)).toBe('XXXXXXXX1234');
    }
  });

  it('is refused unmasked or partly masked', () => {
    for (const given of ['XXXX 1234', 'XXXX XXXX 123A', '1234 XXXX 5678', 'XXXXXXXXX1234']) {
      expect(
        codeOf(() => checkedIdNumber(allowing(), 'aadhaar_masked', given)),
        given,
      ).toBe('ID_NUMBER_INVALID');
    }
  });
});

describe('a full Aadhaar number', () => {
  it('is refused under every type, however it is grouped', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^\d{12}$/),
        fc.constantFrom(...ID_TYPES),
        fc.constantFrom('', ' ', '-', '.', '/', '_', '\u200b', ' - '),
        (digits, type, gap) => {
          const given = [digits.slice(0, 4), digits.slice(4, 8), digits.slice(8)].join(gap);
          expect(codeOf(() => checkedIdNumber(allowing(), type, given))).toBe(
            'AADHAAR_NUMBER_REFUSED',
          );
        },
      ),
    );
  });
});

describe('an Aadhaar in another guise', () => {
  it('is refused in full-width digits, and as a sixteen-digit Virtual ID', () => {
    const refused = (type: IdType, given: string) =>
      codeOf(() => checkedIdNumber(allowing(), type, given));
    expect(refused('voter_id', '４３２１ ４３２１ ５６７８')).toBe('AADHAAR_NUMBER_REFUSED');
    expect(refused('passport', '9123 4567 8901 2345')).toBe('AADHAAR_NUMBER_REFUSED');
    // Before the type is even looked at, so a type switched off says the same.
    expect(
      codeOf(() => checkedIdNumber(allowing(['pan']), 'aadhaar_offline', '432143215678')),
    ).toBe('AADHAAR_NUMBER_REFUSED');
  });
});

describe('the other IDs', () => {
  it('are taken as given, trimmed', () => {
    expect(checkedIdNumber(allowing(), 'pan', ' ABCPE1234F ')).toBe('ABCPE1234F');
    expect(checkedIdNumber(allowing(), 'voter_id', 'ABC1234567')).toBe('ABC1234567');
    expect(checkedIdNumber(allowing(), 'passport', 'K1234567')).toBe('K1234567');
    expect(checkedIdNumber(allowing(), 'driving_licence', 'KA01 20110012345')).toBe(
      'KA01 20110012345',
    );
  });

  it('refuses a voter ID or passport not in its format', () => {
    expect(codeOf(() => checkedIdNumber(allowing(), 'voter_id', 'AB12345678'))).toBe(
      'ID_NUMBER_INVALID',
    );
    expect(codeOf(() => checkedIdNumber(allowing(), 'passport', '12345678'))).toBe(
      'ID_NUMBER_INVALID',
    );
  });

  it('are taken only when the setting allows them', () => {
    const panOnly = allowing(['pan']);
    expect(codeOf(() => checkedIdNumber(panOnly, 'passport', 'K1234567'))).toBe(
      'ID_TYPE_NOT_ALLOWED',
    );
    expect(codeOf(() => checkedIdNumber(panOnly, 'aadhaar_masked', 'XXXXXXXX1234'))).toBe(
      'ID_TYPE_NOT_ALLOWED',
    );
    expect(checkedIdNumber(panOnly, 'pan', 'ABCPE1234F')).toBe('ABCPE1234F');
  });
});

describe('the setting', () => {
  it('allows masked Aadhaar and the other IDs as shipped (offline waits for its adapter), never none', () => {
    expect(ID_TYPES_ALLOWED.default).toEqual([
      'aadhaar_masked',
      'pan',
      'voter_id',
      'driving_licence',
      'passport',
    ]);
    expect(ID_TYPES).not.toContain('aadhaar');
    expect(ID_TYPES_ALLOWED.public).toBe(true);
    expect(ID_TYPES_ALLOWED.help).toContain('Lawyer to confirm');
    expect(valueProblems(ID_TYPES_ALLOWED, [])).toEqual(['at least one ID must be allowed']);
    expect(valueProblems(ID_TYPES_ALLOWED, ['aadhaar'])).not.toEqual([]);
    expect(valueProblems(ID_TYPES_ALLOWED, ['pan'])).toEqual([]);
  });
});
