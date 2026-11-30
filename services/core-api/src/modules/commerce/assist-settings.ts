// Grounded assistance's settings (docs/design/grounded-assistance.md §6; plan TD-20): each
// capability's own switch, what a buyer must acknowledge before substituting, and the notes'
// limits. Each policy choice is per buying business with the scope `party:<org id>`; each is a
// shipped default until someone edits it, and each is for the owner to confirm. Ops' switch and
// daily quota per AI purpose are the gateway's (ai-gateway.md G1).
import {
  boolean,
  defineSetting,
  enumOf,
  int,
  listOf,
  type SettingDefinition,
  type SettingType,
} from '../settings';
import { DEFAULT_MATERIAL, DIFFERENCE_KINDS, SPEC_APPROVED_POLICIES } from './substitution-rules';

type Described<T extends SettingType> = Pick<
  SettingDefinition<T>,
  'key' | 'type' | 'unit' | 'default' | 'public' | 'group' | 'label' | 'help' | 'scopes'
>;
/** A limit Commerce edits alone, in force once saved (settings.ts's `limit`). */
const limit = <const T extends SettingType>(d: Described<T>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'immediate',
    approval: 'one',
    edit: 'commerce:manage',
    ...d,
  });

const GROUP = 'Trade › Assistance';
const BUSINESS = ['default', 'party'] as const;

export const SUBSTITUTIONS_ENABLED = limit({
  key: 'commerce.substitutions.enabled',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: [...BUSINESS],
  group: GROUP,
  label: 'Offer substitutes on BOQ rows',
  // Owner to confirm the default.
  help: 'On: a matched BOQ row shows interchangeable products offered now with their differences, and the buyer may approve one. Off for a business: none are shown or approved for it. Per buying business with the scope party:<org id>.',
});

export const SUBSTITUTION_MATERIAL = limit({
  key: 'commerce.substitutions.material',
  type: listOf(enumOf(DIFFERENCE_KINDS), DIFFERENCE_KINDS.length),
  unit: 'choice',
  default: [...DEFAULT_MATERIAL],
  public: false,
  scopes: [...BUSINESS],
  group: GROUP,
  label: 'Differences a buyer must acknowledge before substituting',
  // Owner to confirm the default.
  help: 'Each difference of a kind listed here must be acknowledged, as it stands at approval, before a substitute replaces a BOQ row’s product; the others are shown only.',
});

export const SUBSTITUTION_SPEC_APPROVED = limit({
  key: 'commerce.substitutions.spec_approved',
  type: enumOf(SPEC_APPROVED_POLICIES),
  unit: 'choice',
  default: 'warn',
  public: false,
  scopes: [...BUSINESS],
  group: GROUP,
  label: 'Substituting a product whose specification was approved',
  // Owner to confirm the default.
  help: 'warn: allowed once the buyer acknowledges it; receiving then holds the bulk until the substitute is approved. block: refused.',
});

export const ASSIST_SUBSTITUTION_NOTES = limit({
  key: 'commerce.assist.substitution_notes',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: [...BUSINESS],
  group: GROUP,
  label: 'AI notes on substitutes',
  // Owner to confirm the default.
  help: 'On: a buyer may ask for a note that explains a row’s substitutes from their recorded differences, each point citing them. Off: the differences table alone.',
});

export const ASSIST_OFFER_EXPLANATIONS = limit({
  key: 'commerce.assist.offer_explanations',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: [...BUSINESS],
  group: GROUP,
  label: 'AI notes on an RFQ comparison',
  // Owner to confirm the default.
  help: 'On: a buyer may ask for a note that explains where the bids of a comparison differ and what its figures assume, each point citing dated bids. Off: the comparison alone.',
});

export const ASSIST_EXCEPTION_SUMMARIES = limit({
  key: 'commerce.assist.exception_summaries',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'AI summaries of order exceptions for Ops',
  // Owner to confirm the default.
  help: 'On: staff who may read an order exception may ask for a summary written from its recorded events, each point citing them. Off: the exception’s record alone.',
});

export const ASSIST_NOTE_POINTS = limit({
  key: 'commerce.assist.note_points',
  type: int({ min: 1, max: 12 }),
  unit: 'count',
  default: 6,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Points in an AI note at most',
  // Owner to confirm the default.
  help: '',
});

export const ASSIST_NOTES_PER_HOUR = limit({
  key: 'commerce.assist.notes_per_hour',
  type: int({ min: 1, max: 1_000 }),
  unit: 'count',
  default: 30,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'AI notes one person may ask for an hour',
  // Owner to confirm the default.
  help: 'The day’s notes per organisation are each purpose’s quota at the AI gateway.',
});

export const assistSettings = [
  SUBSTITUTIONS_ENABLED,
  SUBSTITUTION_MATERIAL,
  SUBSTITUTION_SPEC_APPROVED,
  ASSIST_SUBSTITUTION_NOTES,
  ASSIST_OFFER_EXPLANATIONS,
  ASSIST_EXCEPTION_SUMMARIES,
  ASSIST_NOTE_POINTS,
  ASSIST_NOTES_PER_HOUR,
];
