// Support desk rules (docs/design/support.md §3): kinds, channels, the ticket's states and the
// deadlines each kind runs against. Pure, so tested without a database.
import { stateMachine } from '@platform/kernel';

export const TICKET_KINDS = ['question', 'complaint', 'dispute', 'grievance'] as const;
export type TicketKind = (typeof TICKET_KINDS)[number];

/**
 * `nch`: a complaint the National Consumer Helpline forwarded through its convergence programme,
 * logged by Support with NCH's docket number (consumer-protection-2026.md CP8).
 */
export const CHANNELS = ['web', 'phone', 'whatsapp', 'sms', 'email', 'staff', 'nch'] as const;
export type Channel = (typeof CHANNELS)[number];

/** An outside docket number (NCH's): letters, digits, `/` and `-`, at most 40. */
export const EXTERNAL_REF = /^[A-Za-z0-9][A-Za-z0-9/-]{0,39}$/;

/**
 * CP8: why a ticket's channel and docket do not fit together; null when they do. A complaint NCH
 * forwards carries its docket and runs as a grievance (its deadlines, its acknowledgement); a docket
 * belongs to nothing else.
 */
export function externalRefProblem(
  channel: Channel,
  kind: TicketKind,
  externalRef: string | null,
): 'EXTERNAL_REF_REQUIRED' | 'NCH_IS_GRIEVANCE' | 'EXTERNAL_REF_NOT_EXPECTED' | null {
  if (channel !== 'nch') return externalRef === null ? null : 'EXTERNAL_REF_NOT_EXPECTED';
  if (externalRef === null) return 'EXTERNAL_REF_REQUIRED';
  return kind === 'grievance' ? null : 'NCH_IS_GRIEVANCE';
}

export const TICKET_STATUSES = ['open', 'waiting', 'resolved', 'closed'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const TEAMS = ['support', 'ops', 'finance'] as const;
export type Team = (typeof TEAMS)[number];

export const ENTRY_KINDS = [
  'created',
  'reply',
  'customer_message',
  'note',
  'status',
  'assigned',
  'escalated',
  'linked',
  'dispute',
  'resolved',
  'reopened',
  'csat',
  'sla_breach',
] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

/** §3. Reopening (resolved → open) is allowed within REOPEN_WINDOW_MS of resolution. */
export const TICKET = stateMachine<TicketStatus>('support_ticket', {
  open: ['waiting', 'resolved'],
  waiting: ['open', 'resolved'],
  resolved: ['open', 'closed'],
  closed: [],
});

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** S3: response and resolution deadlines by kind, in calendar time (§9 Q2). */
export const DEADLINES: Record<TicketKind, { respondMs: number; resolveMs: number }> = {
  question: { respondMs: 24 * HOUR, resolveMs: 3 * DAY },
  complaint: { respondMs: 24 * HOUR, resolveMs: 7 * DAY },
  dispute: { respondMs: 24 * HOUR, resolveMs: 7 * DAY },
  // IT (Intermediary Guidelines) Rules 2021 r.3(2)(a): acknowledge in 24 hours, resolve in 15 days,
  // stricter than the E-Commerce Rules 2020 r.4(5) (48 hours, a month), so both are met
  // (intermediary-takedowns.md D1). CA/lawyer to confirm.
  grievance: { respondMs: 24 * HOUR, resolveMs: 15 * DAY },
};

export const REOPEN_WINDOW_MS = 7 * DAY;
/** A resolved ticket nobody reopens or rates closes itself after this. */
export const AUTO_CLOSE_AFTER_MS = 7 * DAY;
export const MAX_BODY = 4000;
export const SWEEP_BATCH = 100;

export function deadlines(
  kind: TicketKind,
  from: Date,
  rules: { respondMs: number; resolveMs: number } = DEADLINES[kind],
): { respondBy: Date; resolveBy: Date } {
  const { respondMs, resolveMs } = rules;
  return {
    respondBy: new Date(from.getTime() + respondMs),
    resolveBy: new Date(from.getTime() + resolveMs),
  };
}

/** A resolved ticket can be reopened for a week (a setting) after its resolution. */
export const canReopen = (resolvedAt: Date | null, now: Date, windowMs = REOPEN_WINDOW_MS) =>
  resolvedAt !== null && now.getTime() - resolvedAt.getTime() <= windowMs;
