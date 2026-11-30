// Service-line licences (docs/design/service-licences.md SL2; plan TC-06): the kinds of
// licence or registration a vendor may hold, which of them each service line requires, and whether
// the requirement is enforced at all. Commercial, two people decide each, so any choice can be
// switched back; every value is the lawyer's to confirm (compliance checklist §14.12).
import {
  boolean,
  defineSetting,
  listOf,
  recordsOf,
  text,
  type RecordValue,
  type SettingsReader,
} from '../settings';
import {
  LICENCE_CODE_PATTERN,
  MAX_LICENCE_KINDS,
  MAX_REQUIRED_LICENCES,
  type LicenceKind,
  type LicenceTerms,
} from './licence-rules';

const LAWYER = 'Lawyer to confirm.';
/** One line people read: no markup characters. */
const LINE = '^[^<>\\n]+$';

const common = {
  kind: 'commercial',
  timing: 'immediate',
  approval: 'two',
  edit: 'network:manage',
  public: false,
  group: 'Network › Service-line licences',
} as const;

/** SL2: the shipped kinds (lawyer to confirm which a service needs, and which expire). */
export const SHIPPED_LICENCE_KINDS: readonly LicenceKind[] = [
  { code: 'rera_agent', label: 'RERA agent registration', needsExpiry: false, perState: true },
  { code: 'psara', label: 'PSARA licence', needsExpiry: false, perState: true },
  { code: 'contractor_licence', label: 'Contractor licence', needsExpiry: false, perState: false },
  {
    code: 'electrical_licence',
    label: 'Electrical contractor licence',
    needsExpiry: false,
    perState: false,
  },
  { code: 'insurance', label: 'Public liability insurance', needsExpiry: true, perState: false },
];

export const LICENCE_KINDS = defineSetting({
  ...common,
  key: 'network.licences.kinds',
  scopes: ['default'],
  type: recordsOf(
    [
      { name: 'code', type: text(40, LICENCE_CODE_PATTERN) },
      { name: 'label', type: text(80, LINE) },
      { name: 'needsExpiry', type: boolean() },
      { name: 'perState', type: boolean() },
    ],
    { unique: ['code'], maxItems: MAX_LICENCE_KINDS },
  ),
  unit: 'text',
  default: SHIPPED_LICENCE_KINDS as unknown as readonly RecordValue[],
  label: 'Licences a vendor may hold',
  help: `Each kind of licence or registration a service line may require: its code, the name vendors and Ops see, whether it must carry the last day it is in force (needsExpiry; one past that day no longer counts), and whether it is held per state (perState: RERA and PSARA are granted by each state, so a vendor needs one in the site's state). A code is never reused for another kind. ${LAWYER}`,
});

export const LICENCES_REQUIRED = defineSetting({
  ...common,
  key: 'network.licences.required',
  scopes: ['default', 'service'],
  type: listOf(text(40, LICENCE_CODE_PATTERN), MAX_REQUIRED_LICENCES),
  unit: 'choice',
  default: [],
  label: 'Licences a service requires',
  help: `Per service (scope service:<code>), the kinds a vendor must hold, verified by Ops and in force, before it is invited to that service's work, given a quick job of it, or publishes an offering on its line: e.g. rera_agent for property sales (RERA Act 2016 s.9), psara for security and facility management (PSARA 2005 s.4), a contractor's licence for construction, an electrical contractor's licence for electrical work (the state's licensing rules under the Electricity Act 2003 and the CEA safety regulations), insurance. None as shipped. A code not among the kinds is ignored. ${LAWYER}`,
  valueCheck: (value) => {
    const codes = value as readonly string[];
    const twice = codes.find((code, i) => codes.indexOf(code) !== i);
    return twice === undefined ? [] : [`${twice} appears twice`];
  },
});

export const LICENCES_ENFORCED = defineSetting({
  ...common,
  key: 'network.licences.enforced',
  scopes: ['default'],
  type: boolean(),
  unit: 'flag',
  default: true,
  label: 'Licences are checked',
  help: `On: a vendor without a licence its service requires is left out of matching, refused on a shortlist or a quick job, and cannot publish an offering. Off: the requirements are shown to vendors and Ops but nothing is refused. On as shipped. ${LAWYER}`,
});

export const licenceSettings = [LICENCE_KINDS, LICENCES_REQUIRED, LICENCES_ENFORCED] as const;

/** The licence rules in force at `at` for a service: its kinds, its requirement, enforcement. */
export function licenceTermsAt(
  settings: SettingsReader,
  serviceCode: string,
  at?: Date,
): LicenceTerms {
  return {
    kinds: settings.at(LICENCE_KINDS, at) as unknown as readonly LicenceKind[],
    required: settings.at(LICENCES_REQUIRED, at, `service:${serviceCode}`) as readonly string[],
    enforced: settings.at(LICENCES_ENFORCED, at),
  };
}
