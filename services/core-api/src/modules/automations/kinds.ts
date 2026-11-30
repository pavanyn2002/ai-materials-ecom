// Automations and webhook endpoints as definition items (docs/design/adaptability.md §6.3,
// D-ADAPT-11, D-ADAPT-3): `when` (an allow-listed event core-api receives through its inbox, or
// a schedule), `if` (the bounded grammar of expression.ts) and `then` (at most ten actions from a
// fixed list). Webhook endpoints hold no secret: their secrets are sealed in their own table.
// Pure.
import { isPermission } from '@platform/authz';
import { z } from 'zod';
import { defineItemKind, FIELD_KEY, namesStaff, type ItemContext } from '../customise';
import { checkWebhookUrl, URL_REFUSALS } from './webhook-signing';
import { Expr, expressionProblems, pathsOf, PATH } from './expression';
import { parseCron } from './schedule';

/**
 * The events a rule may start on (the code allow-list the owner's Terraform routes to core-api's
 * inbox; adaptability.md §6.3). Each is a registered event of `@platform/contracts` (tested).
 */
export const TRIGGER_EVENTS = {
  'projects.stage.sla_breached.v1': 'A project or quick job stayed in a stage past its SLA',
  // TP-19: v2, the version core-api emits; a rule reads who made the request as `data.by`.
  'projects.project.requested.v2': 'A project was requested',
  'projects.inspection.completed.v1': 'A project’s inspection was completed',
  'projects.contract.signed.v1': 'Both parties signed a project’s contract',
  'projects.milestone.funded.v1': 'A customer’s payment funded a milestone',
  'projects.invitation.accepted.v1': 'A vendor accepted its invitation to a project',
  'projects.invitation.declined.v1': 'A vendor declined its invitation to a project',
  'projects.milestone.completed.v2': 'A vendor completed a milestone',
  'projects.milestone.issue_raised.v1': 'A customer raised an issue on a milestone',
  'projects.milestone.issue_resolved.v1': 'An issue on a milestone was resolved',
  'projects.project.completed.v1': 'A project was completed',
  'projects.project.cancelled.v1': 'A project was cancelled',
  'projects.review.reminder.v1': 'A completed project’s customer was reminded to review it',
  'projects.quick_job.booked.v1': 'A customer booked a quick job',
  'projects.quick_job.issue_raised.v1': 'A customer raised an issue on a quick job',
  'crm.lead.created.v1': 'A new lead came in',
  'crm.lead.sla_breached.v1': 'A lead’s first response is overdue',
  'support.ticket.opened.v1': 'A support ticket was opened',
  'support.ticket.resolved.v1': 'A support ticket was resolved',
  'support.ticket.sla_breached.v1': 'A support ticket missed a deadline',
  'aftersales.request.opened.v1': 'A warranty or service request was opened',
  'aftersales.request.sla_breached.v1': 'A warranty or service request missed a deadline',
  'network.party.status_changed.v1': 'A business’s review status changed',
  'customise.field_value.set.v1': 'A custom field exposed in events was set',
} as const satisfies Record<string, string>;
export type TriggerEvent = keyof typeof TRIGGER_EVENTS;
export const isTriggerEvent = (type: string): type is TriggerEvent =>
  Object.prototype.hasOwnProperty.call(TRIGGER_EVENTS, type);

/** Hard bounds (D-ADAPT-11); the settings move within them. */
export const MAX_ACTIONS = 10;
export const MAX_ACTIVE_RULES = 100;
export const MAX_RULE_RUNS_PER_HOUR = 1_000;

/** Core fields a rule may set (§6.3: never amounts, tax, status, identity or money's dates). */
export const CORE_FIELDS = {
  /** A lead's next follow-up, this many hours from the run (1 to 720). */
  'core:lead_follow_up_hours': 'A lead’s next follow-up, in hours from now',
} as const;
export type CoreField = keyof typeof CORE_FIELDS;
export const isCoreField = (field: string): field is CoreField =>
  Object.prototype.hasOwnProperty.call(CORE_FIELDS, field);

/** Comms' staff alert lists (`comms.lists.*`). */
export const STAFF_LISTS = ['finance', 'support', 'presales'] as const;
/** Support's teams, for a ticket's assignment. */
export const TICKET_TEAMS = ['support', 'ops', 'finance'] as const;

const UserId = z.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/);
const PermissionName = z.string().refine(isPermission, 'not a permission');
export const ENDPOINT_KEY = /^[a-z][a-z0-9_-]{1,39}$/;
const TemplateKey = z.string().regex(/^[a-z][a-z0-9_.-]{1,99}$/);

const Recipient = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('customer') }).strict(),
  z.object({ kind: z.literal('vendor') }).strict(),
  z.object({ kind: z.literal('assignee') }).strict(),
  z.object({ kind: z.literal('staff'), userIds: z.array(UserId).min(1).max(20) }).strict(),
  z.object({ kind: z.literal('list'), list: z.enum(STAFF_LISTS) }).strict(),
]);
export type Recipient = z.infer<typeof Recipient>;

/** A template variable: a path into the trigger's facts (never custom values), or a literal. */
const Variable = z.union([
  z.object({ path: z.string().regex(PATH) }).strict(),
  z.string().max(200),
  z.number().finite(),
  z.boolean(),
]);

const FieldValue = z.union([
  z.string().max(4096),
  z.number().finite(),
  z.boolean(),
  z.array(z.string().max(200)).max(100),
  z.null(),
]);

export const Action = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('notify'),
      /** A published Comms message template; consent, quiet hours and DLT apply at send. */
      template: TemplateKey,
      to: z.array(Recipient).min(1).max(5),
      variables: z
        .record(z.string().regex(/^[a-z][a-zA-Z0-9_]{0,39}$/), Variable)
        .refine((v) => Object.keys(v).length <= 20, 'at most 20 variables')
        .default({}),
    })
    .strict(),
  z
    .object({
      type: z.literal('assign'),
      target: z.enum(['lead', 'ticket']),
      strategy: z.enum(['named', 'round_robin', 'least_open']),
      staff: z.array(UserId).min(1).max(20),
      /** A ticket's team (required for tickets). */
      team: z.enum(TICKET_TEAMS).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('create_task'),
      title: z.string().trim().min(3).max(120),
      assignee: z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('staff'), userId: UserId }).strict(),
        z
          .object({
            kind: z.literal('permission'),
            permission: PermissionName,
            /** A city's name, or `record` for the record's own city. */
            city: z.string().trim().min(1).max(80).optional(),
          })
          .strict(),
      ]),
      dueInHours: z.number().int().min(1).max(720).default(24),
    })
    .strict(),
  z
    .object({
      type: z.literal('set_field'),
      /** A custom field's key (`<recordType>.<field>`) or a core field of CORE_FIELDS. */
      field: z.string().min(3).max(80),
      value: FieldValue,
    })
    .strict(),
  z
    .object({
      type: z.literal('call_webhook'),
      /** A `webhook_endpoint` item's key. */
      endpoint: z.string().regex(ENDPOINT_KEY),
    })
    .strict(),
]);
export type Action = z.infer<typeof Action>;

const When = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('event'),
      event: z.string().regex(/^[a-z][a-z-]*(\.[a-z][a-z_]*){2,}\.v[1-9]\d*$/),
    })
    .strict(),
  z.object({ kind: z.literal('schedule'), cron: z.string().trim().max(60) }).strict(),
]);

/** Whether an action works on the trigger's record (a schedule has none). */
export const needsRecord = (action: Action): boolean =>
  action.type === 'assign' ||
  action.type === 'set_field' ||
  (action.type === 'notify' &&
    action.to.some((r) => ['customer', 'vendor', 'assignee'].includes(r.kind))) ||
  (action.type === 'create_task' &&
    action.assignee.kind === 'permission' &&
    action.assignee.city === 'record');

export const AutomationBody = z
  .object({
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().max(500).optional(),
    when: When,
    if: Expr.optional(),
    then: z.array(Action).min(1).max(MAX_ACTIONS),
    /** This rule's runs an hour (default: `automations.budget.rule_runs_per_hour`). */
    maxRunsPerHour: z.number().int().min(1).max(MAX_RULE_RUNS_PER_HOUR).optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });
    if (body.if) for (const p of expressionProblems(body.if)) issue(['if'], p);
    if (body.when.kind === 'schedule') {
      const cron = parseCron(body.when.cron);
      if (typeof cron === 'string') issue(['when', 'cron'], cron);
      // A schedule has no event and no record: nothing to read or act on.
      if (body.if && pathsOf(body.if).some((p) => !p.startsWith('event.'))) {
        issue(['if'], 'a scheduled rule reads only event.* (the slot’s time)');
      }
      body.then.forEach((a, i) => {
        if (needsRecord(a)) issue(['then', i], `${a.type} needs a record; a schedule has none`);
      });
    }
    body.then.forEach((a, i) => {
      if (a.type === 'assign' && a.strategy === 'named' && a.staff.length !== 1) {
        issue(['then', i, 'staff'], 'a named assignment names one person');
      }
      if (a.type === 'assign' && (a.target === 'ticket') !== (a.team !== undefined)) {
        issue(['then', i, 'team'], 'a ticket’s assignment names its team; a lead’s does not');
      }
      if (a.type === 'set_field' && !isCoreField(a.field) && !FIELD_KEY.test(a.field)) {
        issue(['then', i, 'field'], 'a custom field’s key (<recordType>.<field>) or a core field');
      }
      if (
        a.type === 'set_field' &&
        a.field === 'core:lead_follow_up_hours' &&
        !(
          typeof a.value === 'number' &&
          Number.isInteger(a.value) &&
          a.value >= 1 &&
          a.value <= 720
        )
      ) {
        issue(['then', i, 'value'], 'whole hours from 1 to 720');
      }
    });
  });
export type AutomationBody = z.output<typeof AutomationBody>;

/**
 * D-ADAPT-3: a second person when a rule calls a webhook, notifies customers or vendors, or sets
 * a field (an approval condition may read any field: R3-26's policies are not read here, so every
 * `set_field` counts); one person for staff-only notify, assign and task rules.
 */
export function automationNeedsTwo(body: AutomationBody): boolean {
  return body.then.some(
    (a) =>
      a.type === 'call_webhook' ||
      a.type === 'set_field' ||
      (a.type === 'notify' && a.to.some((r) => r.kind === 'customer' || r.kind === 'vendor')),
  );
}

/** What a rule reads of a custom field's body in force. */
interface FieldFacts {
  deleted?: boolean;
  type?: string;
}

/** A5: what the body names that this release or the register does not offer. */
export function automationProblems(body: AutomationBody, ctx: ItemContext): string[] {
  const problems: string[] = [];
  if (body.when.kind === 'event' && !isTriggerEvent(body.when.event)) {
    problems.push(`${body.when.event} is not an event automations start on`);
  }
  for (const a of body.then) {
    if (a.type !== 'set_field' || isCoreField(a.field)) continue;
    const field = ctx.inForce('custom_field', a.field) as FieldFacts | null;
    if (!field || field.deleted) {
      problems.push(`${a.field} is not a custom field in force`);
    } else if (field.type === 'money') {
      // §6.3: a rule never sets an amount, even a display-only one an approval may read.
      problems.push(`${a.field} is an amount, which a rule never sets`);
    }
  }
  const inForce = ctx.keysInForce('automation');
  if (!ctx.standing && !inForce.includes(ctx.key) && inForce.length >= MAX_ACTIVE_RULES) {
    problems.push(`at most ${MAX_ACTIVE_RULES} automations are in force at once`);
  }
  return problems;
}

export const AUTOMATION = defineItemKind({
  kind: 'automation',
  label: 'Automation',
  help: 'When an event happens or on a schedule, if a condition holds, do up to ten actions.',
  schema: AutomationBody,
  permission: 'customise:manage',
  keyPattern: /^[a-z][a-z0-9_.-]{1,59}$/,
  twoPerson: (body) => automationNeedsTwo(body),
  validate: (body, ctx) => automationProblems(body, ctx),
  dependsOn: (body) =>
    body.then.flatMap((a) =>
      a.type === 'call_webhook'
        ? [{ kind: 'webhook_endpoint', key: a.endpoint }]
        : a.type === 'set_field' && !isCoreField(a.field)
          ? [{ kind: 'custom_field', key: a.field }]
          : [],
    ),
  // §10.1: a rule naming staff by id (recipients, assignees) is this deployment's own.
  packaging: { environmentSpecific: (body) => namesStaff(body.then) },
});

export const WebhookEndpointBody = z
  .object({
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().max(500).optional(),
    /** W1: https, no credentials, a public name or address; resolved and checked at each send. */
    url: z.string().max(500),
  })
  .strict();
export type WebhookEndpointBody = z.output<typeof WebhookEndpointBody>;

/** W1 at drafting; the host allow-list is the drafting check's (it reads a setting). */
export function endpointProblems(body: WebhookEndpointBody): string[] {
  const checked = checkWebhookUrl(body.url);
  return checked.ok ? [] : [`url: ${URL_REFUSALS[checked.reason]}`];
}

/** External reach: always two people (D-ADAPT-3). */
export const WEBHOOK_ENDPOINT = defineItemKind({
  kind: 'webhook_endpoint',
  label: 'Webhook endpoint',
  help: 'An outside address automations send signed calls to.',
  schema: WebhookEndpointBody,
  permission: 'webhooks:manage',
  keyPattern: ENDPOINT_KEY,
  twoPerson: () => true,
  validate: (body) => endpointProblems(body),
  // §10.1: an endpoint's address is the deployment's own (staging calls a test receiver); its
  // secret is sealed in its own table and never travels.
  packaging: { environmentSpecific: () => true },
});
