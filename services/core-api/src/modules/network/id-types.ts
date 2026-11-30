// The IDs a background check takes (docs/design/network.md I1a; plan TC-04). A full
// Aadhaar number is never collected: Aadhaar is accepted masked (its first eight digits hidden,
// as UIDAI's masked Aadhaar shows it) or through the provider's offline verification (the
// Aadhaar paperless offline e-KYC XML or DigiLocker, on the provider's own page: the real adapter
// does that step, so the type ships off until one does), and the types allowed are a setting the
// lawyer confirms. Any ID number whose digits are twelve (an Aadhaar number) or sixteen (its
// Virtual ID), with whatever separators, is refused whatever type it is given as.
import { AppError } from '@platform/kernel';
import { defineSetting, enumOf, listOf, type SettingsReader } from '../settings';

export const ID_TYPES = [
  'aadhaar_masked',
  'aadhaar_offline',
  'pan',
  'voter_id',
  'driving_licence',
  'passport',
] as const;
export type IdType = (typeof ID_TYPES)[number];

/** The Aadhaar types: the number travels masked, its last four digits only. */
const AADHAAR_TYPES: ReadonlySet<IdType> = new Set(['aadhaar_masked', 'aadhaar_offline']);

/** Eight hidden digits (X or *) and the last four, once separators are gone. */
const MASKED_AADHAAR = /^[Xx*]{8}(\d{4})$/;
/** An Aadhaar number (twelve digits) or its Virtual ID (sixteen), once separators are gone. */
const FULL_AADHAAR = /^(\d{12}|\d{16})$/;
/** The formats of the IDs that have one: a voter's EPIC and an Indian passport. */
const FORMATS: Partial<Record<IdType, RegExp>> = {
  voter_id: /^[A-Z]{3}\d{7}$/,
  passport: /^[A-Z]\d{7}$/,
};

/**
 * The number with every separator gone (spaces, dots, slashes, underscores, zero-width or any
 * other), its full-width digits and letters folded first; X and * kept for a masked Aadhaar.
 */
const compact = (value: string) => value.normalize('NFKC').replace(/[^0-9A-Za-z*]/g, '');

export const ID_TYPES_ALLOWED = defineSetting({
  key: 'network.checks.id_types',
  kind: 'commercial',
  timing: 'immediate',
  approval: 'two',
  edit: 'network:manage',
  scopes: ['default'],
  type: listOf(enumOf(ID_TYPES), ID_TYPES.length),
  unit: 'choice',
  // Offline verification ships off: the mock provider has no offline step (D17 procurement).
  default: ID_TYPES.filter((type) => type !== 'aadhaar_offline'),
  // Pro offers only these on the check form.
  public: true,
  group: 'Network › Background checks',
  label: 'IDs a check takes',
  help: 'The IDs a person may give for a background check: aadhaar_masked (the first eight digits hidden, as UIDAI’s masked Aadhaar shows them), aadhaar_offline (verified by the provider from the offline e-KYC XML or DigiLocker; the number is given masked), pan, voter_id, driving_licence, passport. A full Aadhaar number is never taken, whatever is chosen here (Aadhaar Act 2016 s.29; Aadhaar (Data Security) Regulations 2016). Lawyer to confirm.',
  valueCheck: (value) =>
    Array.isArray(value) && value.length === 0 ? ['at least one ID must be allowed'] : [],
});

export const idTypeSettings = [ID_TYPES_ALLOWED] as const;

const refused = (code: string, message: string) => new AppError(code, 422, message);

/**
 * I1a: the ID number as it is sent to the provider, after the checks: a type the setting allows,
 * never a full Aadhaar number or Virtual ID, a voter ID or passport in its format, and an Aadhaar
 * type only as the masked form (`XXXXXXXX1234`). Refused
 * before consent is recorded, so nothing of a refused number is kept or sent.
 */
export function checkedIdNumber(
  settings: SettingsReader,
  idType: IdType,
  idNumber: string,
): string {
  const value = compact(idNumber);
  if (FULL_AADHAAR.test(value)) {
    throw refused(
      'AADHAAR_NUMBER_REFUSED',
      'We do not take a full Aadhaar number: give it masked, with only its last four digits.',
    );
  }
  const allowed = settings.at(ID_TYPES_ALLOWED) as readonly IdType[];
  if (!allowed.includes(idType)) {
    throw refused('ID_TYPE_NOT_ALLOWED', 'Give one of the IDs the form offers.');
  }
  if (!AADHAAR_TYPES.has(idType)) {
    const format = FORMATS[idType];
    if (format && !format.test(value.toUpperCase())) {
      throw refused('ID_NUMBER_INVALID', 'That ID number is not in its format; check it.');
    }
    return idNumber.trim();
  }
  const masked = MASKED_AADHAAR.exec(value);
  if (!masked) {
    throw refused(
      'ID_NUMBER_INVALID',
      'Give your masked Aadhaar: eight X’s and its last four digits, e.g. XXXX XXXX 1234.',
    );
  }
  return `XXXXXXXX${masked[1]}`;
}
