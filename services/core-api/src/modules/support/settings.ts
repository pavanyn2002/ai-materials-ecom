// Support's settings (docs/design/configuration.md §10 S3): each kind's response and resolution
// deadlines, the reopen and auto-close windows and the default team. `DEADLINES` stays the shipped
// default (C10). The grievance timelines are published in the terms (C7) and capped by the stricter
// of two rules: the IT (Intermediary Guidelines and Digital Media Ethics Code) Rules 2021 r.3(2)(a),
// acknowledged within 24 hours and resolved within 15 days, over the Consumer Protection
// (E-Commerce) Rules 2020 r.4(5)'s 48 hours and a month (intermediary-takedowns.md D1). An
// engineering reading: CA/lawyer to confirm.
import { boolean, defineSetting, duration, enumOf, text, type SettingsReader } from '../settings';
import {
  AUTO_CLOSE_AFTER_MS,
  DEADLINES,
  REOPEN_WINDOW_MS,
  TEAMS,
  TICKET_KINDS,
  type TicketKind,
} from './rules';

const HOUR_MS = 3_600_000;
/** The law's ceilings on the grievance pair: IT Rules 2021 r.3(2)(a). */
export const GRIEVANCE_RESPOND_CAP = 24;
export const GRIEVANCE_RESOLVE_CAP = 15;
const DAY_MS = 24 * HOUR_MS;
const NAMES: Record<TicketKind, string> = {
  question: 'Questions',
  complaint: 'Complaints',
  dispute: 'Disputes',
  grievance: 'Grievances',
};

const deadlinesOf = (kind: TicketKind) => {
  const grievance = kind === 'grievance';
  const common = {
    kind: 'commercial',
    edit: 'support:manage',
    scopes: ['default'],
    public: true,
    tags: ['sla'],
    group: `Support › ${NAMES[kind]}`,
    ...(grievance
      ? ({ timing: 'dated', approval: 'two', policy: 'terms' } as const)
      : ({ timing: 'immediate', approval: 'one' } as const)),
  } as const;
  return {
    respond: defineSetting({
      ...common,
      key: `support.deadlines.${kind}.respond_hours`,
      type: duration('hours', { min: 1, max: grievance ? GRIEVANCE_RESPOND_CAP : 168 }),
      unit: 'hours',
      default: DEADLINES[kind].respondMs / HOUR_MS,
      label: 'Answered within',
      help: grievance
        ? 'Hours to acknowledge a grievance; the IT Rules 2021 r.3(2)(a) allow at most 24 (the E-Commerce Rules 48). Published in the terms. CA/lawyer to confirm.'
        : 'Hours to the first answer, stamped on each ticket when it is opened.',
    }),
    resolve: defineSetting({
      ...common,
      key: `support.deadlines.${kind}.resolve_days`,
      type: duration('days', { min: 1, max: grievance ? GRIEVANCE_RESOLVE_CAP : 90 }),
      unit: 'days',
      default: DEADLINES[kind].resolveMs / DAY_MS,
      label: 'Resolved within',
      help: grievance
        ? 'Days to resolve a grievance; the IT Rules 2021 r.3(2)(a) allow at most 15 (the E-Commerce Rules a month). Published in the terms. CA/lawyer to confirm.'
        : 'Days to resolve, stamped on each ticket when it is opened or reopened.',
    }),
  };
};

export const DEADLINE_SETTINGS = Object.fromEntries(
  TICKET_KINDS.map((kind) => [kind, deadlinesOf(kind)]),
) as Record<TicketKind, ReturnType<typeof deadlinesOf>>;

const limit = {
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'support:manage',
  scopes: ['default'],
  group: 'Support › Tickets',
} as const;

export const REOPEN_DAYS = defineSetting({
  ...limit,
  key: 'support.tickets.reopen_days',
  type: duration('days', { min: 1, max: 90 }),
  unit: 'days',
  default: REOPEN_WINDOW_MS / DAY_MS,
  public: true,
  label: 'Reopened within',
  help: 'Days after its resolution in which a customer may reopen a ticket.',
});

export const AUTO_CLOSE_DAYS = defineSetting({
  ...limit,
  key: 'support.tickets.auto_close_days',
  type: duration('days', { min: 1, max: 90 }),
  unit: 'days',
  default: AUTO_CLOSE_AFTER_MS / DAY_MS,
  public: false,
  label: 'Closed by itself after',
  help: 'Days after its resolution that a ticket nobody reopened or rated closes.',
});

export const DEFAULT_TEAM = defineSetting({
  ...limit,
  key: 'support.tickets.default_team',
  type: enumOf(TEAMS),
  unit: 'choice',
  default: 'support',
  public: false,
  label: 'New tickets go to',
  help: 'The team a new ticket is routed to.',
});

/**
 * The National Consumer Helpline (consumer-protection-2026.md CP8): where the help page, a
 * grievance's page and its messages tell a customer they may also go. Public, two people decide;
 * each value is the lawyer's to confirm.
 */
const helpline = {
  kind: 'commercial',
  timing: 'immediate',
  approval: 'two',
  edit: 'support:manage',
  scopes: ['default'],
  public: true,
  group: 'Support › National Consumer Helpline',
} as const;
/** An address on the web a customer opens: https only, one line, no markup. */
const HTTPS = '^https://[^\\s<>"]+$';

export const HELPLINE_SHOWN = defineSetting({
  ...helpline,
  key: 'support.consumer_helpline.shown',
  type: boolean(),
  unit: 'flag',
  default: true,
  label: 'Show the helpline',
  help: 'Tell customers on the help page, a grievance and its messages that they may also approach the National Consumer Helpline. Lawyer to confirm.',
});

export const HELPLINE_PHONE = defineSetting({
  ...helpline,
  key: 'support.consumer_helpline.phone',
  type: text(20, '^[0-9+][0-9 -]{2,19}$'),
  unit: 'text',
  default: '1915',
  label: 'Helpline number',
  help: "The National Consumer Helpline's toll-free number. Lawyer to confirm.",
});

export const HELPLINE_URL = defineSetting({
  ...helpline,
  key: 'support.consumer_helpline.url',
  type: text(200, HTTPS),
  unit: 'text',
  default: 'https://consumerhelpline.gov.in',
  label: 'Helpline portal',
  help: 'Where a customer registers a complaint with the National Consumer Helpline (its INGRAM portal). Lawyer to confirm.',
});

export const HELPLINE_COMMISSION_URL = defineSetting({
  ...helpline,
  key: 'support.consumer_helpline.commission_url',
  type: text(200, HTTPS),
  unit: 'text',
  default: 'https://edaakhil.nic.in',
  label: 'Consumer commission filing',
  help: 'Where a customer files a complaint with a consumer commission (e-Daakhil). Lawyer to confirm.',
});

export const HELPLINE_SETTINGS = [
  HELPLINE_SHOWN,
  HELPLINE_PHONE,
  HELPLINE_URL,
  HELPLINE_COMMISSION_URL,
] as const;

export const supportSettings = [
  ...TICKET_KINDS.flatMap((kind) => Object.values(DEADLINE_SETTINGS[kind])),
  REOPEN_DAYS,
  AUTO_CLOSE_DAYS,
  DEFAULT_TEAM,
  ...HELPLINE_SETTINGS,
];

/** A kind's deadlines in force at `at`, in milliseconds as `DEADLINES` keeps them. */
export const deadlinesIn =
  (settings: SettingsReader) =>
  (kind: TicketKind, at?: Date): { respondMs: number; resolveMs: number } => ({
    respondMs: settings.at(DEADLINE_SETTINGS[kind].respond, at) * HOUR_MS,
    resolveMs: settings.at(DEADLINE_SETTINGS[kind].resolve, at) * DAY_MS,
  });
