// The yearly dark-pattern self-audit (docs/design/consumer-protection-2026.md CP10): each
// certificate {Brand} publishes, as records on the register, and how long one stands before the
// next is due. The site's `/dark-patterns` page reads them from the public settings; two people
// decide each, as for every compliance value (product plan §3.2). The form of the certificate, who
// signs it and the interval are the lawyer's and the owner's to confirm.
import { defineSetting, type SettingDefinition } from './registry';
import { int, recordsOf, text } from './types';

/** One line people read: no markup characters. */
const LINE = '^[^<>\\n]+$';
/** A calendar date, as the console and the page read it. */
const DATE = '^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$';
/** The signed copy: an address on the web, https only. */
const HTTPS = '^https://[^\\s<>"]+$';

/** `2027-02-30` fits DATE but is no day: the date must read back as itself. */
const isCalendarDate = (day: string): boolean => {
  const at = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === day;
};

const common = {
  kind: 'commercial',
  timing: 'immediate',
  approval: 'two',
  edit: 'config:manage',
  scopes: ['default'],
  public: true,
  group: 'Compliance › Dark-pattern self-audit',
} as const;

export const DARK_PATTERN_CERTIFICATES = defineSetting({
  ...common,
  key: 'compliance.dark_patterns.certificates',
  type: recordsOf(
    [
      { name: 'audited_on', type: text(10, DATE) },
      { name: 'period', type: text(120, LINE) },
      { name: 'signed_by', type: text(120, LINE) },
      { name: 'designation', type: text(120, LINE) },
      { name: 'statement', type: text(2000, '^[^<>]+$') },
      { name: 'certificate_url', type: text(300, HTTPS), optional: true },
    ],
    { unique: ['audited_on'], maxItems: 20 },
  ),
  unit: 'text',
  default: [],
  // A date the pattern lets through but the calendar does not (31 April): refused, so a certificate
  // the console takes is never one the site cannot show.
  valueCheck: (value) =>
    (value as readonly { audited_on?: unknown }[]).flatMap((record, i) =>
      typeof record.audited_on === 'string' && !isCalendarDate(record.audited_on)
        ? [`item ${i + 1} audited_on is not a calendar date`]
        : [],
    ),
  label: 'Certificates',
  // Owner to confirm the default.
  help: 'Each yearly self-audit certificate: the day it was signed, the period it covers, who signed it and their designation, its statement and a link to the signed copy. The latest is published on the site.; lawyer to confirm the form.',
});

export const DARK_PATTERN_RENEW_MONTHS = defineSetting({
  ...common,
  key: 'compliance.dark_patterns.renew_months',
  type: int({ min: 1, max: 24 }),
  unit: 'count',
  default: 12,
  label: 'A new one is due after (months)',
  help: 'Months a certificate stands before the site says the next self-audit is due. Lawyer to confirm.',
});

export const complianceSettings: readonly SettingDefinition[] = [
  DARK_PATTERN_CERTIFICATES,
  DARK_PATTERN_RENEW_MONTHS,
];
