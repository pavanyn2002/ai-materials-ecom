// CRM rules (docs/design/crm.md L3, L5, §3): first-response deadlines in business hours, the
// pipeline, and which agent gets a new lead. Pure, so tested without a database.
import { stateMachine } from '@platform/kernel';

export const LEAD_SOURCES = [
  'web_form',
  'whatsapp',
  'sms',
  'call',
  'ad_form',
  'referral',
  'walk_in',
] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];

export const LEAD_STATUSES = [
  'new',
  'contacted',
  'qualified',
  'consult_booked',
  'inspection_booked',
  'quoted',
  'won',
  'lost',
  'junk',
] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

/** L1: a number has at most one lead in these states. */
export const OPEN_STATUSES: readonly LeadStatus[] = [
  'new',
  'contacted',
  'qualified',
  'consult_booked',
  'inspection_booked',
  'quoted',
];
export const isOpen = (status: LeadStatus) => OPEN_STATUSES.includes(status);

/** L7: these stages need a qualification on record. */
export const QUALIFIED_STATUSES: readonly LeadStatus[] = [
  'qualified',
  'consult_booked',
  'inspection_booked',
  'quoted',
];

export const BUDGET_BANDS = ['under_1l', '1l_3l', '3l_7l', '7l_15l', 'over_15l'] as const;
export const TIMELINES = ['now', 'within_1m', 'within_3m', 'later'] as const;
export const PROPERTY_TYPES = ['apartment', 'independent_house', 'villa', 'commercial'] as const;
export type BudgetBand = (typeof BUDGET_BANDS)[number];
export type PropertyType = (typeof PROPERTY_TYPES)[number];

/** What presales learnt (§11); the brief is what Projects starts from. */
export interface Qualification {
  budgetBand: (typeof BUDGET_BANDS)[number];
  timeline: (typeof TIMELINES)[number];
  propertyType: (typeof PROPERTY_TYPES)[number];
  services: string[];
  brief: string;
}

export const SNIPPET_KINDS = ['script', 'quick_reply'] as const;
export type SnippetKind = (typeof SNIPPET_KINDS)[number];

/**
 * §11: the stage a booking moves a lead to, or null when the lead is already there or beyond. A
 * booking needs a qualified lead (L7).
 */
export function stageAfterBooking(
  status: LeadStatus,
  type: 'consult' | 'site_visit',
): LeadStatus | null {
  if (type === 'consult') return status === 'qualified' ? 'consult_booked' : null;
  return status === 'qualified' || status === 'consult_booked' ? 'inspection_booked' : null;
}

/** Where a project's events take its lead (§12, TP-14). */
export type ProjectSignal = 'inspection_booked' | 'quoted' | 'won' | 'lost';

/** The pipeline in order (§3); `lost` and `junk` close a lead from anywhere on it. */
const PIPELINE: readonly LeadStatus[] = [
  'new',
  'contacted',
  'qualified',
  'consult_booked',
  'inspection_booked',
  'quoted',
  'won',
];

/** Why a cancelled project closes its lead as lost (Q11.4): the system's words, not an agent's. */
export const PROJECT_CANCELLED_REASON = 'Its project was cancelled';

/**
 * L8 (§12): the stage a project event moves its lead to, or null to leave it where it is. Only
 * forward, skipping the stages between (the work has moved on whatever the pipeline recorded);
 * never out of a closed lead; the qualified stages still need a qualification on record (L7);
 * and a cancelled project closes its lead as lost only when no other live project is on it.
 */
export function stageFromProject(
  status: LeadStatus,
  signal: ProjectSignal,
  facts: { qualified: boolean; otherLiveProjects: boolean },
): LeadStatus | null {
  if (!isOpen(status)) return null;
  if (signal === 'lost') return facts.otherLiveProjects ? null : 'lost';
  if (PIPELINE.indexOf(signal) <= PIPELINE.indexOf(status)) return null;
  if (QUALIFIED_STATUSES.includes(signal) && !facts.qualified) return null;
  return signal;
}

/** Follow-ups are set at most this far ahead (§11). */
export const FOLLOW_UP_MAX_DAYS = 90;

const closing = ['lost', 'junk'] as const;

/** §3: forward through the stages, close from any open one, reopen a lost or junk lead. */
export const LEAD = stateMachine<LeadStatus>('lead', {
  new: ['contacted', 'qualified', ...closing],
  contacted: ['qualified', 'consult_booked', 'inspection_booked', ...closing],
  qualified: ['consult_booked', 'inspection_booked', 'quoted', ...closing],
  consult_booked: ['inspection_booked', 'quoted', ...closing],
  inspection_booked: ['quoted', ...closing],
  quoted: ['won', ...closing],
  won: [],
  lost: ['new'],
  junk: ['new'],
});

export interface BusinessHours {
  /** Minutes after midnight IST. */
  open: number;
  close: number;
}

/** Q1: 09:00 to 21:00 IST, every day. */
export const BUSINESS_HOURS: BusinessHours = { open: 9 * 60, close: 21 * 60 };
export const FIRST_RESPONSE_MINUTES = 15;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const IST = 330 * MINUTE;

/** Minutes since midnight IST, and that midnight as an instant. */
function istDay(at: Date) {
  const shifted = at.getTime() + IST;
  const midnight = shifted - (shifted % DAY) - IST;
  return { minute: Math.floor((at.getTime() - midnight) / MINUTE), midnight };
}

/**
 * L3: `minutes` of business time after `from`. The clock runs only inside business hours, so a
 * lead at 20:55 is due at 09:10 the next morning and one at 02:00 at 09:15.
 */
export function addBusinessMinutes(
  from: Date,
  minutes: number,
  hours: BusinessHours = BUSINESS_HOURS,
): Date {
  let { minute, midnight } = istDay(from);
  let remaining = minutes;
  let exact = from.getTime() - midnight - minute * MINUTE;
  for (let day = 0; day < 8; day += 1) {
    if (minute < hours.open) {
      minute = hours.open;
      exact = 0;
    }
    if (minute < hours.close) {
      const available = hours.close - minute;
      if (remaining <= available) {
        return new Date(midnight + (minute + remaining) * MINUTE + exact);
      }
      remaining -= available;
    }
    midnight += DAY;
    minute = hours.open;
    exact = 0;
  }
  throw new Error('business hours never open');
}

export interface Agent {
  userId: string;
  active: boolean;
  cities: string[];
}

/**
 * Who gets a new lead: an active agent covering its city (an agent with no cities covers all),
 * with the fewest open leads, then the lowest id. If nobody covers the city, any active agent:
 * a lead is better answered from elsewhere than not at all. Null when nobody is active.
 */
export function chooseAgent(
  agents: readonly Agent[],
  openLeads: ReadonlyMap<string, number>,
  city: string | null,
): string | null {
  const active = agents.filter((a) => a.active);
  const covers = (a: Agent) =>
    a.cities.length === 0 ||
    (city !== null && a.cities.some((c) => c.toLowerCase() === city.toLowerCase()));
  const covering = active.filter(covers);
  const ranked = [...(covering.length > 0 ? covering : active)].sort(
    (a, b) =>
      (openLeads.get(a.userId) ?? 0) - (openLeads.get(b.userId) ?? 0) ||
      a.userId.localeCompare(b.userId),
  );
  return ranked[0]?.userId ?? null;
}

/** +919900000001 → +91 ••••• •0001 (L2). */
export const maskPhone = (phone: string) => `${phone.slice(0, 3)} ••••• •${phone.slice(-4)}`;
