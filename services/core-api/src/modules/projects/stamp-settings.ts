// Stamp duty and the e-sign bar (docs/design/stamp-duty.md §4; plan TC-03): the per-state,
// per-document stamp-duty rules and who bears each, a statutory, dated, two-person list Finance
// changes from a date (migration 0168 seeds Karnataka's works-contract rule, off); and, per service
// line, whether its contracts may be signed electronically at all (the IT Act's First Schedule
// excludes a contract for the sale or conveyance of immovable property). Every value is the
// lawyer's to confirm.
import { AppError } from '@platform/kernel';
import { gstStates } from '../pricing';
import {
  boolean,
  bps,
  defineSetting,
  enumOf,
  paise,
  recordsOf,
  text,
  type SettingsReader,
} from '../settings';
import {
  MAX_STAMP_PAISE,
  MAX_STAMP_RATE_BPS,
  MAX_STAMP_RULES,
  STAMP_COMPUTATIONS,
  STAMP_DOCUMENTS,
  STAMP_PATTERNS,
  STAMP_PAYERS,
  SHIPPED_STAMP_RULES,
  stampFor,
  stampRulesProblems,
  type ContractStamp,
  type StampDocument,
  type StampRule,
} from './stamp-rules';

const LAWYER = 'Lawyer to confirm.';
const money = () => paise({ min: 0, max: MAX_STAMP_PAISE });

export const STAMP_DUTY_RULES = defineSetting({
  key: 'projects.stamp_duty.rules',
  kind: 'statutory',
  timing: 'dated',
  approval: 'two',
  edit: 'config:tax:manage',
  scopes: ['default'],
  type: recordsOf(
    [
      { name: 'code', type: text(40, STAMP_PATTERNS.code) },
      { name: 'enabled', type: boolean() },
      { name: 'state', type: text(2, STAMP_PATTERNS.state) },
      { name: 'document', type: enumOf(STAMP_DOCUMENTS) },
      { name: 'article', type: text(200) },
      { name: 'computation', type: enumOf(STAMP_COMPUTATIONS) },
      { name: 'fixedPaise', type: money(), optional: true },
      { name: 'rateBps', type: bps({ min: 0, max: MAX_STAMP_RATE_BPS }), optional: true },
      { name: 'minPaise', type: money(), optional: true },
      { name: 'maxPaise', type: money(), optional: true },
      { name: 'payer', type: enumOf(STAMP_PAYERS) },
    ],
    { unique: ['code'], maxItems: MAX_STAMP_RULES },
  ),
  unit: 'text',
  // C6, C10: as 0168 seeds it: Karnataka's rule, off, so nothing is stamped as shipped.
  default: SHIPPED_STAMP_RULES,
  public: false,
  group: 'Projects › Stamp duty',
  label: 'Stamp duty on contracts',
  help: `One rule per state (its two-digit GST code, 29 is Karnataka) and document (works_contract: a project's first contract; works_contract_change: each version a change makes): its code, whether it is on, the article the contract prints, the duty (fixed: fixedPaise; ad_valorem: rateBps on the contract's value, GST included, rounded up to the rupee, within minPaise and maxPaise) and who bears it (customer, vendor, or shared equally). A contract keeps the duty in force when it is drawn up; its e-stamp is bought through the signing provider before either party signs. ${LAWYER}`,
  valueCheck: stampRulesProblems,
});

export const ESIGN_EXCLUDED = defineSetting({
  key: 'projects.esign.excluded',
  kind: 'commercial',
  timing: 'immediate',
  approval: 'two',
  edit: 'config:manage',
  scopes: ['default', 'service'],
  type: boolean(),
  unit: 'flag',
  default: false,
  public: false,
  group: 'Projects › Stamp duty',
  label: 'Not to be signed electronically',
  help: `On for a service (or every service): its contracts cannot be signed electronically, as the Information Technology Act 2000 (s.1(4), First Schedule) excludes a contract for the sale or conveyance of immovable property or any interest in it. No contract is drawn up for such a service, and one drawn up before is not sent for signing. Off everywhere as shipped. ${LAWYER}`,
});

export const STAMP_SETTINGS = [STAMP_DUTY_RULES, ESIGN_EXCLUDED] as const;

/**
 * The rules in force at `at` (default now). A reader without the register (tools, tests built on
 * the shipped defaults) or a date before the seeded row reads the shipped list, which is how
 * every contract was drawn up before TC-03 (C10): rules none of which is on.
 */
export function stampRulesAt(settings: SettingsReader, at?: Date): readonly StampRule[] {
  try {
    return settings.at(STAMP_DUTY_RULES, at) as unknown as readonly StampRule[];
  } catch (error) {
    if (error instanceof AppError && error.code === 'SETTING_MISSING') return [];
    throw error;
  }
}

/**
 * ST2: the stamp a contract version fixes when it is drawn up at `at`, for the site's state (an
 * address's letters or a GST code). None when no rule in force falls on it.
 */
export function contractStampAt(
  settings: SettingsReader,
  input: { siteState: string | undefined; document: StampDocument; valuePaise: bigint },
  at: Date,
): ContractStamp | null {
  if (!input.siteState) return null;
  const states = gstStates(settings, at);
  const stateCode = states.gstCode(input.siteState);
  if (!stateCode) return null;
  return stampFor(stampRulesAt(settings, at), {
    stateCode,
    stateName: states.name(stateCode) ?? stateCode,
    document: input.document,
    valuePaise: input.valuePaise,
  });
}

/** ST5: a service whose contracts may not be signed electronically refuses to contract online. */
export function assertMayESign(
  settings: SettingsReader | undefined,
  serviceCode: string,
  at?: Date,
): void {
  if (!settings?.at(ESIGN_EXCLUDED, at, `service:${serviceCode}`)) return;
  throw new AppError(
    'ESIGN_EXCLUDED',
    409,
    'Contracts for this service cannot be signed electronically; ask support how to sign it on paper.',
  );
}
