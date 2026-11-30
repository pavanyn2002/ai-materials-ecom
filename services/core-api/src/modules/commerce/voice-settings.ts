// Voice order drafts' and support answers' settings (docs/design/voice-support.md §6; plan
// TD-25): the languages whose evaluation passed (none as shipped, so everything here is off, V1),
// each capability's own switch per buying business (`party:<org id>`, off as shipped), and every
// number the rules use. Each is a shipped default until someone edits it; each is for the owner
// to confirm. Ops' switch and daily quota per AI purpose are the gateway's (ai-gateway.md G1).
import {
  boolean,
  defineSetting,
  enumOf,
  int,
  listOf,
  type SettingDefinition,
  type SettingType,
} from '../settings';
import {
  CANDIDATES_CEILING,
  LINES_CEILING,
  QUANTITY_CEILING,
  TRANSCRIPT_CEILING,
  VOICE_LANGUAGES,
} from './voice-rules';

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

const GROUP = 'Trade › Voice and support';
const BUSINESS = ['default', 'party'] as const;
/** The audio a request may carry at most, whatever the setting: the route's body limit. */
export const AUDIO_KB_CEILING = 4_096;

export const VOICE_EVALUATED_LANGUAGES = limit({
  key: 'commerce.voice.evaluated_languages',
  type: listOf(enumOf(VOICE_LANGUAGES), VOICE_LANGUAGES.length),
  unit: 'choice',
  default: [],
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Languages whose voice evaluation passed',
  // Owner to confirm the default.
  help: 'Voice order drafts and support answers work only in the languages listed here, and for nobody while the list is empty. Add a language only after its evaluation over recorded site audio passed.',
});

export const VOICE_ORDER_DRAFTS = limit({
  key: 'commerce.voice.order_drafts',
  type: boolean(),
  unit: 'flag',
  default: false,
  public: false,
  scopes: [...BUSINESS],
  group: GROUP,
  label: 'Order drafts from spoken or typed words',
  // Owner to confirm the default.
  help: 'On: a buyer may say or type what they need and get draft lines they correct and confirm one by one into their own cart. Nothing is ever added, ordered or paid for them. Switch it on per business, scope party:<org id>.',
});

export const VOICE_SUPPORT_ANSWERS = limit({
  key: 'commerce.voice.support_answers',
  type: boolean(),
  unit: 'flag',
  default: false,
  public: false,
  scopes: [...BUSINESS],
  group: GROUP,
  label: 'Support answers from a person’s own orders',
  // Owner to confirm the default.
  help: 'On: a buyer may ask about their orders and get an answer written only from their own orders, each sentence naming the order with its time and link, with a person at Support one link away. Switch it on per business, scope party:<org id>.',
});

export const VOICE_AUDIO_INPUT = limit({
  key: 'commerce.voice.audio_input',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: [...BUSINESS],
  group: GROUP,
  label: 'Audio may be sent for a transcript',
  // Owner to confirm the default.
  help: 'On: speech is sent to the speech-to-text provider and not kept. Off for a business: its people type instead.',
});

export const VOICE_LANGUAGES_SPOKEN = limit({
  key: 'commerce.voice.languages',
  type: listOf(enumOf(VOICE_LANGUAGES), VOICE_LANGUAGES.length),
  unit: 'choice',
  default: ['en-IN'],
  public: false,
  scopes: [...BUSINESS],
  group: GROUP,
  label: 'Languages spoken, most likely first',
  // Owner to confirm the default.
  help: 'Only the languages also listed as evaluated are in force. Per business.',
});

export const VOICE_MAX_AUDIO_KB = limit({
  key: 'commerce.voice.max_audio_kb',
  type: int({ min: 64, max: AUDIO_KB_CEILING }),
  unit: 'count',
  default: 1_024,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Largest audio for a transcript, in kilobytes',
  // Owner to confirm the default.
  help: 'About a minute of speech at 1024.',
});

export const VOICE_MAX_TRANSCRIPT = limit({
  key: 'commerce.voice.max_transcript_chars',
  type: int({ min: 100, max: TRANSCRIPT_CEILING }),
  unit: 'count',
  default: 1_000,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Longest transcript, in characters',
  // Owner to confirm the default.
  help: 'An audio’s transcript is cut here, and a draft or a question takes no more.',
});

export const VOICE_MAX_LINES = limit({
  key: 'commerce.voice.max_lines',
  type: int({ min: 1, max: LINES_CEILING }),
  unit: 'count',
  default: 20,
  public: false,
  scopes: [...BUSINESS],
  group: GROUP,
  label: 'Lines in a voice draft at most',
  // Owner to confirm the default.
  help: 'Per business.',
});

export const VOICE_CANDIDATES = limit({
  key: 'commerce.voice.candidates',
  type: int({ min: 1, max: CANDIDATES_CEILING }),
  unit: 'count',
  default: 3,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Products offered for a drafted line at most',
  // Owner to confirm the default.
  help: '',
});

export const VOICE_CHECK_ABOVE = limit({
  key: 'commerce.voice.check_quantity_above',
  type: int({ min: 1, max: QUANTITY_CEILING }),
  unit: 'count',
  default: 100,
  public: false,
  scopes: [...BUSINESS],
  group: GROUP,
  label: 'A quantity above this must be ticked as checked',
  // Owner to confirm the default.
  help: 'Before a drafted line is confirmed into the cart. Per business.',
});

export const VOICE_CHECK_SOUND_ALIKES = limit({
  key: 'commerce.voice.check_sound_alikes',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: [...BUSINESS],
  group: GROUP,
  label: 'Quantities that sound like another must be ticked as checked',
  // Owner to confirm the default.
  help: 'Thirteen and thirty to nineteen and ninety, when heard from audio and left as heard. Per business.',
});

export const VOICE_CHECK_UNIT = limit({
  key: 'commerce.voice.check_unit',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: [...BUSINESS],
  group: GROUP,
  label: 'A unit said that is not the unit sold must be ticked as checked',
  // Owner to confirm the default.
  help: 'Ten kilograms said for a product sold by the bag. Per business.',
});

export const VOICE_SUPPORT_ORDERS = limit({
  key: 'commerce.voice.support_orders',
  type: int({ min: 1, max: 20 }),
  unit: 'count',
  default: 5,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Recent orders a support answer is written from',
  // Owner to confirm the default.
  help: 'The person’s own, newest first.',
});

export const VOICE_SUPPORT_DAYS = limit({
  key: 'commerce.voice.support_days',
  type: int({ min: 1, max: 730 }),
  unit: 'days',
  default: 90,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'How far back those orders may be',
  // Owner to confirm the default.
  help: '',
});

export const VOICE_STALE_AFTER_HOURS = limit({
  key: 'commerce.voice.stale_after_hours',
  type: int({ min: 1, max: 720 }),
  unit: 'hours',
  default: 24,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'An order in progress unchanged for this long is said to be possibly out of date',
  // Owner to confirm the default.
  help: 'In the answer, its citations and the list of orders.',
});

export const VOICE_ANSWER_POINTS = limit({
  key: 'commerce.voice.answer_points',
  type: int({ min: 1, max: 12 }),
  unit: 'count',
  default: 4,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Points in a support answer at most',
  // Owner to confirm the default.
  help: '',
});

const perHour = (key: string, value: number, label: string) =>
  limit({
    key,
    type: int({ min: 1, max: 1_000 }),
    unit: 'count',
    default: value,
    public: false,
    scopes: ['default'],
    group: GROUP,
    label,
    // Owner to confirm the default.
    help: 'Per person. The day’s calls per business are each purpose’s quota at the AI gateway.',
  });

export const VOICE_TRANSCRIPTS_PER_HOUR = perHour(
  'commerce.voice.transcripts_per_hour',
  20,
  'Transcripts one person may ask for an hour',
);
export const VOICE_DRAFTS_PER_HOUR = perHour(
  'commerce.voice.drafts_per_hour',
  20,
  'Voice drafts one person may ask for an hour',
);
export const VOICE_CONFIRMS_PER_HOUR = perHour(
  'commerce.voice.confirms_per_hour',
  120,
  'Drafted lines one person may match again or confirm an hour',
);
export const VOICE_ANSWERS_PER_HOUR = perHour(
  'commerce.voice.answers_per_hour',
  20,
  'Support answers one person may ask for an hour',
);

export const VOICE_RECORD_DAYS = limit({
  key: 'commerce.voice.record_days',
  type: int({ min: 1, max: 730 }),
  unit: 'days',
  default: 180,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'How long a confirmation of a drafted line is kept',
  // Owner to confirm the default.
  help: 'Who confirmed which product and quantity from which draft, without any words said. Deleted after this.',
});

export const voiceSettings = [
  VOICE_EVALUATED_LANGUAGES,
  VOICE_ORDER_DRAFTS,
  VOICE_SUPPORT_ANSWERS,
  VOICE_AUDIO_INPUT,
  VOICE_LANGUAGES_SPOKEN,
  VOICE_MAX_AUDIO_KB,
  VOICE_MAX_TRANSCRIPT,
  VOICE_MAX_LINES,
  VOICE_CANDIDATES,
  VOICE_CHECK_ABOVE,
  VOICE_CHECK_SOUND_ALIKES,
  VOICE_CHECK_UNIT,
  VOICE_SUPPORT_ORDERS,
  VOICE_SUPPORT_DAYS,
  VOICE_STALE_AFTER_HOURS,
  VOICE_ANSWER_POINTS,
  VOICE_TRANSCRIPTS_PER_HOUR,
  VOICE_DRAFTS_PER_HOUR,
  VOICE_CONFIRMS_PER_HOUR,
  VOICE_ANSWERS_PER_HOUR,
  VOICE_RECORD_DAYS,
];
