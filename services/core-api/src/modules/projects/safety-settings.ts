// Site safety's settings (docs/design/site-safety.md §7): per business (`party:<org id>`), each with
// the recommended default for the owner to confirm. No statute value is set here (§7, §11).
import {
  defineSetting,
  enumOf,
  int,
  type SettingDefinition,
  type SettingsReader,
  type SettingType,
} from '../settings';
import {
  BACKDATE_CEILING,
  PERMIT_HOURS_CEILING,
  PHOTOS_CEILING,
  SEVERITIES,
  type Severity,
} from './safety-rules';

type Described<T extends SettingType> = Pick<
  SettingDefinition<T>,
  'key' | 'type' | 'unit' | 'default' | 'public' | 'label' | 'help'
>;

const GROUP = 'Projects › Site safety';

/** A limit Ops edit alone, in force once saved, for the business named or for all. */
const limit = <const T extends SettingType>(d: Described<T>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'immediate',
    approval: 'one',
    edit: 'config:manage',
    scopes: ['default', 'party'],
    group: GROUP,
    ...d,
  });

export const SAFETY_NOTIFY_FROM = limit({
  key: 'projects.safety.notify_from',
  type: enumOf(SEVERITIES),
  unit: 'choice',
  default: 'serious',
  public: false,
  label: 'Incidents from this severity tell the business’s owners',
  // Owner to confirm the default.
  help: 'An incident or near miss at or above this severity sends the owners a message: minor, moderate, serious or fatal. Per business.',
});

export const SAFETY_PERMIT_MAX_HOURS = limit({
  key: 'projects.safety.permit_max_hours',
  type: int({ min: 1, max: PERMIT_HOURS_CEILING }),
  unit: 'hours',
  default: 12,
  public: false,
  label: 'The longest a permit to work runs',
  // Owner to confirm the default.
  help: 'A permit to work (hot work, height and the like) is valid for at most this many hours. Per business.',
});

export const SAFETY_BACKDATE_DAYS = limit({
  key: 'projects.safety.backdate_days',
  type: int({ min: 0, max: BACKDATE_CEILING }),
  unit: 'days',
  default: 7,
  public: false,
  label: 'How far back an incident may be recorded',
  // Owner to confirm the default.
  help: 'An incident is recorded within this many days of when it happened. Per business.',
});

export const SAFETY_MAX_PHOTOS = limit({
  key: 'projects.safety.max_photos',
  type: int({ min: 1, max: PHOTOS_CEILING }),
  unit: 'count',
  default: 6,
  public: false,
  label: 'Photos on one incident or safety check',
  // Owner to confirm the default.
  help: 'An incident or a checklist carries at most this many photos. Per business.',
});

export const safetySettings = [
  SAFETY_NOTIFY_FROM,
  SAFETY_PERMIT_MAX_HOURS,
  SAFETY_BACKDATE_DAYS,
  SAFETY_MAX_PHOTOS,
] as const;

export interface SafetyTerms {
  notifyFrom: Severity;
  permitMaxHours: number;
  backdateDays: number;
  maxPhotos: number;
}

export function safetyTerms(settings: SettingsReader, orgId: string, at: Date): SafetyTerms {
  const party = `party:${orgId}`;
  return {
    notifyFrom: settings.at(SAFETY_NOTIFY_FROM, at, party),
    permitMaxHours: settings.at(SAFETY_PERMIT_MAX_HOURS, at, party),
    backdateDays: settings.at(SAFETY_BACKDATE_DAYS, at, party),
    maxPhotos: settings.at(SAFETY_MAX_PHOTOS, at, party),
  };
}
