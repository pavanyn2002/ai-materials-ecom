// Project schedules' and engineering records' settings (docs/design/project-schedule.md §7): each
// feature's switch per business (`party:<org id>`), off until its row passes its gate, and every
// number and choice with the recommended default. Each is for the owner to confirm.
import {
  boolean,
  defineSetting,
  enumOf,
  int,
  listOf,
  text,
  type SettingDefinition,
  type SettingsReader,
  type SettingType,
} from '../settings';
import { SIGNOFF_BY, RECORDS_CEILING, type SignoffBy } from './engineering-rules';
import { isRealDate, WEEKDAYS, WORKING_WEEK } from './schedule-calendar';
import { DURATION_CEILING, TASKS_CEILING } from './schedule-plan-rules';

type Described<T extends SettingType> = Pick<
  SettingDefinition<T>,
  'key' | 'type' | 'unit' | 'default' | 'public' | 'label' | 'help' | 'valueCheck'
>;

/** A limit Ops edit alone, in force once saved, for the business named or for all (party scope). */
const limit = <const T extends SettingType>(group: string, d: Described<T>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'immediate',
    approval: 'one',
    edit: 'config:manage',
    scopes: ['default', 'party'],
    group,
    ...d,
  });

const SCHEDULE = 'Projects › Schedule';
const ENGINEERING = 'Projects › Engineering records';

export const SCHEDULE_ENABLED = limit(SCHEDULE, {
  key: 'projects.schedule.enabled',
  type: boolean(),
  unit: 'flag',
  default: false,
  public: false,
  label: 'A business plans its contracted projects with a schedule',
  // Owner to confirm the default.
  help: 'On: the business’s owners plan a contracted project as tasks with durations and dependencies, see the critical path, freeze a baseline, record progress and take materials need-by dates and crew demand from it. Off: what exists is shown and nothing is written. Switch it on per business, scope party:<vendor org id>.',
});

export const SCHEDULE_WORKING_DAYS = limit(SCHEDULE, {
  key: 'projects.schedule.working_days',
  type: listOf(enumOf(WEEKDAYS), 7),
  unit: 'choice',
  default: [...WORKING_WEEK],
  public: false,
  label: 'Working days',
  // Owner to confirm the default.
  help: 'The days the business works; durations and waits count only these. At least one day. Per business.',
  valueCheck: (value) =>
    Array.isArray(value) && value.length === 0 ? ['must name at least one working day'] : [],
});

export const SCHEDULE_HOLIDAYS = limit(SCHEDULE, {
  key: 'projects.schedule.holidays',
  type: listOf(text(10, '^\\d{4}-\\d{2}-\\d{2}$'), 400),
  unit: 'text',
  default: [],
  public: false,
  label: 'Dates no one works',
  // Owner to confirm the default.
  help: 'Calendar dates as YYYY-MM-DD, skipped as well as the days off. Per business.',
  valueCheck: (value) =>
    Array.isArray(value)
      ? value
          .filter((date) => typeof date === 'string' && !isRealDate(date))
          .map((date) => `${String(date)} is not a calendar date`)
      : [],
});

export const SCHEDULE_MAX_TASKS = limit(SCHEDULE, {
  key: 'projects.schedule.max_tasks',
  type: int({ min: 1, max: TASKS_CEILING }),
  unit: 'count',
  default: 300,
  public: false,
  label: 'Tasks in one project’s plan',
  // Owner to confirm the default.
  help: 'A plan with more is refused. Per business.',
});

export const SCHEDULE_MAX_DURATION_DAYS = limit(SCHEDULE, {
  key: 'projects.schedule.max_duration_days',
  type: int({ min: 1, max: DURATION_CEILING }),
  unit: 'days',
  default: 365,
  public: false,
  label: 'The longest task, in working days',
  // Owner to confirm the default.
  help: 'A task longer than this is refused; split it. Per business.',
});

export const SCHEDULE_NEED_BY_LEAD_DAYS = limit(SCHEDULE, {
  key: 'projects.schedule.need_by_lead_days',
  type: int({ min: 0, max: 30 }),
  unit: 'days',
  default: 1,
  public: false,
  label: 'Materials needed this many working days before their task starts',
  // Owner to confirm the default.
  help: 'The need-by date proposed for a materials row is its earliest task’s start less this. 0: on the day the task starts. Per business.',
});

export const ENGINEERING_ENABLED = limit(ENGINEERING, {
  key: 'projects.engineering.enabled',
  type: boolean(),
  unit: 'flag',
  default: false,
  public: false,
  label: 'A business keeps engineering records on its contracted projects',
  // Owner to confirm the default.
  help: 'On: structural and site checks, inspections against drawings, quality checks and snags are recorded and signed off by a named engineer. Off: what exists is shown and nothing is written. Switch it on per business, scope party:<vendor org id>.',
});

export const ENGINEERING_SIGNOFF_BY = limit(ENGINEERING, {
  key: 'projects.engineering.signoff_by',
  type: enumOf(SIGNOFF_BY),
  unit: 'choice',
  default: 'owner',
  public: false,
  label: 'Who may sign a record off',
  // Owner to confirm the default.
  help: 'owner: the business’s owners only; owner_or_supervisor: its site supervisors too. The engineer’s name and registration are typed at the sign-off. Per business.',
});

export const ENGINEERING_REQUIRE_REGISTRATION = limit(ENGINEERING, {
  key: 'projects.engineering.require_registration',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  label: 'A sign-off carries the engineer’s registration number',
  // Owner to confirm the default.
  help: 'On: a sign-off without a registration number is refused. Per business.',
});

export const ENGINEERING_SEPARATE_SIGNOFF = limit(ENGINEERING, {
  key: 'projects.engineering.separate_signoff',
  type: boolean(),
  unit: 'flag',
  default: false,
  public: false,
  label: 'The signer is not the person who recorded the result',
  // Owner to confirm the default.
  help: 'On: a record is signed off by someone other than who recorded its result (two sets of eyes). Per business.',
});

export const ENGINEERING_MAX_RECORDS = limit(ENGINEERING, {
  key: 'projects.engineering.max_records',
  type: int({ min: 1, max: RECORDS_CEILING }),
  unit: 'count',
  default: 1_000,
  public: false,
  label: 'Engineering records on one project',
  // Owner to confirm the default.
  help: 'Another record is refused past this many. Per business.',
});

export const scheduleSettings = [
  SCHEDULE_ENABLED,
  SCHEDULE_WORKING_DAYS,
  SCHEDULE_HOLIDAYS,
  SCHEDULE_MAX_TASKS,
  SCHEDULE_MAX_DURATION_DAYS,
  SCHEDULE_NEED_BY_LEAD_DAYS,
  ENGINEERING_ENABLED,
  ENGINEERING_SIGNOFF_BY,
  ENGINEERING_REQUIRE_REGISTRATION,
  ENGINEERING_SEPARATE_SIGNOFF,
  ENGINEERING_MAX_RECORDS,
] as const;

/** A business's schedule settings now (§7). */
export interface ScheduleTerms {
  enabled: boolean;
  workingDays: readonly string[];
  holidays: readonly string[];
  maxTasks: number;
  maxDurationDays: number;
  needByLeadDays: number;
}

export function scheduleTerms(settings: SettingsReader, orgId: string, at: Date): ScheduleTerms {
  const party = `party:${orgId}`;
  return {
    enabled: settings.at(SCHEDULE_ENABLED, at, party),
    workingDays: settings.at(SCHEDULE_WORKING_DAYS, at, party),
    holidays: settings.at(SCHEDULE_HOLIDAYS, at, party),
    maxTasks: settings.at(SCHEDULE_MAX_TASKS, at, party),
    maxDurationDays: settings.at(SCHEDULE_MAX_DURATION_DAYS, at, party),
    needByLeadDays: settings.at(SCHEDULE_NEED_BY_LEAD_DAYS, at, party),
  };
}

/** A business's engineering-record settings now (§7). */
export interface EngineeringTerms {
  enabled: boolean;
  signoffBy: SignoffBy;
  requireRegistration: boolean;
  separateSignoff: boolean;
  maxRecords: number;
}

export function engineeringTerms(
  settings: SettingsReader,
  orgId: string,
  at: Date,
): EngineeringTerms {
  const party = `party:${orgId}`;
  return {
    enabled: settings.at(ENGINEERING_ENABLED, at, party),
    signoffBy: settings.at(ENGINEERING_SIGNOFF_BY, at, party),
    requireRegistration: settings.at(ENGINEERING_REQUIRE_REGISTRATION, at, party),
    separateSignoff: settings.at(ENGINEERING_SEPARATE_SIGNOFF, at, party),
    maxRecords: settings.at(ENGINEERING_MAX_RECORDS, at, party),
  };
}
